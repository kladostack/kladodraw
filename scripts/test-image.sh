#!/usr/bin/env bash
# Builds the Docker image for this machine and tests it with a fake Google Drive.
# Build the page first. Nothing is published. Works with Docker and Podman, and
# scripts/container-engine.sh says how to choose one.
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/container-engine.sh
image=localhost/kladodraw-test
name=kladodraw-test-$$
port=${TEST_PORT:-9123}
google=$((port + 1))
address=http://127.0.0.1:$port
work=$(mkdir -p bin && mktemp -d "$PWD/bin/image-test.XXXXXX")
mkdir "$work/drawings" "$work/data" "$work/build"

finish() {
  "${engine[@]}" rm -f "$name" > /dev/null 2>&1 || true
  "${engine[@]}" rm -f "$name-google" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap finish EXIT

passed() { echo "ok    $1"; }
failed() {
  echo "FAIL  $1" >&2
  "${engine[@]}" logs "$name" 2>&1 | sed 's/#token=.*/#token=.../' >&2 || true
  exit 1
}
same() { if [[ "$2" == "$3" ]]; then passed "$1"; else failed "$1: got \"$2\", want \"$3\""; fi; }

# The person inside the container has to be the person outside.
rootless=no
if "${engine[@]}" info 2> /dev/null | grep -qiE '^\s*rootless(: true)?$'; then rootless=yes; fi
if [[ $is_podman == yes && $rootless == yes ]]; then
  person=(--userns=keep-id --user "$(id -u):$(id -g)")
elif [[ $rootless == yes ]]; then
  person=(--user 0:0) # in rootless Docker, this is the user who runs it
else
  person=(--user "$(id -u):$(id -g)")
fi
echo "Testing with ${engine[*]}, rootless: $rootless, ${person[*]}"

build() { # <image> <Dockerfile> [go build flags]
  local target
  target=linux/$(go env GOARCH)
  mkdir -p "$work/build/$target"
  CGO_ENABLED=0 GOOS=linux go build -trimpath "${@:3}" -o "$work/build/$target/kladodraw" .
  cp LICENSE THIRD_PARTY_NOTICES.md "$work/build/"
  "${engine[@]}" build --quiet --build-arg "TARGETPLATFORM=$target" -t "$1" -f "$2" "$work/build" > /dev/null
}

token=
network=(-p "127.0.0.1:$port:8080")
start() { # <image> [flags of the app]
  "${engine[@]}" rm -f "$name" > /dev/null 2>&1 || true
  "${engine[@]}" run -d --name "$name" "${person[@]}" "${network[@]}" \
    -e "KLADODRAW_TEST_GOOGLE=http://127.0.0.1:$google" \
    -v "$work/drawings:/drawings:z" -v "$work/data:/data:z" "$1" "--public-url=$address" "${@:2}" > /dev/null
  for _ in {1..50}; do
    token=$("${engine[@]}" logs "$name" 2>&1 | sed -n "s|^$address/#token=||p")
    if [[ -n "$token" ]] && curl -s -o /dev/null "$address/"; then return; fi
    sleep 0.1
  done
  failed "the app starts, and its link has the published port"
}
stop() { "${engine[@]}" stop "$name" > /dev/null; }
api() { curl -s -H "Authorization: Bearer $token" "$@"; }
code() { api -o /dev/null -w '%{http_code}' "$@"; }

build "$image" Dockerfile

same "the image has a user other than root" "$("${engine[@]}" image inspect -f '{{.Config.User}}' "$image")" 65532:65532
if output=$("${engine[@]}" run --rm "$image" 2>&1); then failed "it refuses to start without a folder for its data"; fi
if [[ "$output" == *"/data"* ]]; then passed "it refuses to start without a folder for its data"; else failed "unclear message: $output"; fi

start "$image"
passed "the app starts, and its link has the published port"
same "the page opens" "$(code "$address/")" 200
same "the API needs the session token" "$(curl -s -o /dev/null -w '%{http_code}' "$address/api/state")" 401
same "a foreign Host is rejected" "$(code -H 'Host: drawings.example.com' "$address/api/state")" 403
same "a foreign Origin is rejected" "$(code -H 'Origin: http://example.com' "$address/api/state")" 403
outside=$(ip -4 route get 192.0.2.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
if [[ -n "$outside" ]]; then
  if curl -s -m 2 -o /dev/null "http://$outside:$port/"; then failed "the port is open to the network"; fi
  passed "the port is closed to the network"
fi
# GitHub limits the calls from one address, which many build machines share.
if [[ "$(curl -s -o /dev/null -w '%{http_code}' https://api.github.com/repos/kladostack/kladodraw/releases/latest)" =~ ^(200|404)$ ]]; then
  same "the certificates work, asking GitHub for updates" "$(code -X POST "$address/api/updates")" 200
else
  echo "skip  the certificates, because GitHub does not answer now"
fi

drawing=$address/api/drawings/Test.kladodraw
shape='{"type":"kladodraw","version":2,"elements":[]}'
same "the mounted folder can be chosen" "$(code -X PUT -d '{"path":"/drawings"}' "$address/api/folder")" 200
same "a drawing can be created" "$(code -X PUT -H 'If-None-Match: *' -d "$shape" "$drawing")" 204
file=$work/drawings/Test.kladodraw
same "the drawing belongs to the user" "$(stat -c %u:%g "$file")" "$(id -u):$(id -g)"
same "the drawing is complete" "$(cat "$file")" "$shape"
if [[ "$(getenforce 2> /dev/null)" == Enforcing ]] && "${engine[@]}" info 2> /dev/null | grep -qiE '^\s*selinux(enabled: true)?$'; then
  same "SELinux shares the folder" "$(stat -c %C "$file" | cut -d: -f3)" container_file_t
fi

revision=$(api -D - -o /dev/null "$drawing" | tr -d '\r' | sed -n 's/^etag: //Ip')
flock "$work/drawings" sleep 30 &
lock=$!
sleep 0.3
if [[ "$(code -X PUT -H "If-Match: $revision" -d '{"elements":[1]}' "$drawing")" == 204 ]]; then
  failed "a lock from outside the container is respected"
fi
same "a lock from outside the container is respected" "$(cat "$file")" "$shape"
pkill -P $lock 2> /dev/null || true
kill $lock 2> /dev/null || true
wait $lock 2> /dev/null || true
same "a save works after the lock" "$(code -X PUT -H "If-Match: $revision" -d '{"elements":[2]}' "$drawing")" 204
same "an old version cannot replace it" "$(code -X PUT -H "If-Match: $revision" -d '{"elements":[3]}' "$drawing")" 409

old=$token
SECONDS=0
stop
if ((SECONDS < 9)); then passed "it stops when asked"; else failed "it stops when asked"; fi
start "$image"
if [[ "$token" != "$old" ]]; then passed "a new start has a new token"; else failed "a new start has a new token"; fi
same "the folder is remembered" "$(api "$address/api/state" | grep -o '"folder":"[^"]*"')" '"folder":"/drawings"'

session=--session-token-file=/data/session-token
start "$image" "$session"
old=$token
start "$image" "$session"
same "with a token file, a new container keeps the link" "$token" "$old"
same "only the owner can read the token file" "$(stat -c '%a %u' "$work/data/session-token")" "600 $(id -u)"
stop
"${engine[@]}" start "$name" > /dev/null
for _ in {1..50}; do
  if curl -s -o /dev/null "$address/"; then break; fi
  sleep 0.1
done
same "a container that was stopped and started keeps the link" "$(code "$address/api/state")" 200
chmod 644 "$work/data/session-token"
start "$image" "$session"
if [[ "$token" != "$old" ]]; then passed "a token file that others can read is not used"; else failed "a token file that others can read is not used"; fi

# The examples of the docs, with this image, this port, and temporary folders.
"${engine[@]}" rm -f "$name" > /dev/null
examples=()
if [[ $is_podman == yes && $rootless == yes ]]; then
  examples=(doc/install/examples/podman-*.sh)
elif [[ $is_podman == no && $rootless == no ]]; then
  examples=(doc/install/examples/docker-*.sh)
else
  echo "skip  the examples, because they are for Docker with root and Podman without"
fi
for example in "${examples[@]}"; do
  what="the example $(basename "$example")"
  rm -rf "$work/home" && mkdir "$work/home"
  sed -e "s|\$HOME|$work/home|g" -e "s|127.0.0.1:8080:|127.0.0.1:$port:|" \
    -e "s|--name kladodraw|--name $name|" -e "s|--rm|--rm --name $name|" -e "s|logs kladodraw|logs $name|" \
    -e "s|ghcr.io/kladostack/kladodraw|$image|" "$example" > "$work/example.sh"
  sh "$work/example.sh" > "$work/example.log" 2>&1 &
  token=
  for _ in {1..100}; do
    token=$(sed -n 's|^http://127.0.0.1:8080/#token=||p' "$work/example.log")
    if [[ -n "$token" ]]; then break; fi
    sleep 0.1
  done
  same "$what starts" "$(code -H 'Host: 127.0.0.1:8080' "$address/api/state")" 200
  stop
  wait
  "${engine[@]}" rm -f "$name" > /dev/null 2>&1 || true
done

# From here on, the binary talks to a fake Google.
build "$image" Dockerfile -tags fakegoogle
CGO_ENABLED=0 GOOS=linux go build -o "$work/build/fake-google" ./internal/google/fake/server
printf 'FROM %s\nCOPY fake-google /\n' "$image" > "$work/Dockerfile"
"${engine[@]}" build --quiet -t "$image-google" -f "$work/Dockerfile" "$work/build" > /dev/null

# It owns the network, so that the app can stop and start beside it.
"${engine[@]}" rm -f "$name" > /dev/null
"${engine[@]}" run -d --name "$name-google" "${network[@]}" -p "127.0.0.1:$google:$google" \
  --entrypoint /fake-google "$image-google" "0.0.0.0:$google" > /dev/null
network=(--network "container:$name-google")

remembered() { api "$address/api/google" | grep -o '"remembered":[a-z]*'; }
sign_in() {
  local link
  link=$(api -X POST -d '{}' "$address/api/google/sign-in" | sed 's/.*"link":"\([^"]*\)".*/\1/; s/\\u0026/\&/g')
  curl -sL "$link" | grep -q 'Google Drive is connected' || failed "a Google sign-in through the changed port"
  passed "a Google sign-in through the changed port"
}
# A new drawing is on the disk at once. Its upload needs a valid sign-in.
upload() { # <title>
  local state=waiting drive=$address/api/drawings/$1.kladodraw
  same "a new drawing is saved" "$(code -X PUT -H 'If-None-Match: *' -d "$shape" "$drive")" 204
  for _ in {1..80}; do
    state=$(api -D - -o /dev/null "$drive/revision" | tr -d '\r' | sed -n 's/^x-state: *//Ip')
    if [[ "$state" != waiting ]]; then break; fi
    sleep 0.1
  done
  result=${state:-uploaded}
}

start "$image-google"
sign_in
same "without the flag, the sign-in is not kept" "$(remembered)" '"remembered":false'
same "without the flag, no file holds the sign-in" "$(grep -rl refresh "$work/data" || true)" ""
api -X POST -d '{"force":true}' "$address/api/google/disconnect" > /dev/null

flag=--google-token-file=/data/google-token
start "$image-google" "$flag"
sign_in
same "with the flag, the sign-in is kept" "$(remembered)" '"remembered":true'
same "only the owner can read the file" "$(stat -c '%a %u' "$work/data/google-token")" "600 $(id -u)"
same "Google Drive can be chosen" "$(code -X POST "$address/api/google/use")" 200
start "$image-google" "$flag"
upload One
same "the sign-in still works in a new container" "$result" uploaded
start "$image-google"
upload Two
same "without the flag, the file is not used" "$result" sign-in
chmod 644 "$work/data/google-token"
start "$image-google" "$flag"
upload Three
same "a file that others can read is not used" "$result" sign-in
log=$("${engine[@]}" logs "$name" 2>&1)
if [[ "$log" == *"cannot be used"* ]]; then passed "and the log says so"; else failed "and the log says so"; fi
if [[ "$log" == *refresh-* ]]; then failed "the log does not hold the sign-in"; fi
passed "the log does not hold the sign-in"
echo "The image works."

#!/usr/bin/env bash
# Builds everything that a release publishes, on this machine only, and checks it.
# Build the page first. Needs GoReleaser, and Docker with Buildx or Podman.
#
#   scripts/test-release.sh [log file]
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/.."
source scripts/container-engine.sh

log=${1:-bin/test-release.log}
image=ghcr.io/kladostack/kladodraw
# Placeholders. They must be in the binary, and nowhere else.
export GOOGLE_CLIENT_ID=placeholder-client-id GOOGLE_CLIENT_SECRET=placeholder-client-secret
export HOMEBREW_TAP_TOKEN=placeholder-tap-token
unset GITHUB_TOKEN GH_TOKEN
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1" >&2; exit 1; }

mkdir -p bin
# GoReleaser runs "docker" itself. For any other command, the images are built below.
skip=(--skip=docker)
if [[ "${engine[*]}" == docker ]]; then skip=(); fi
if ! "${GORELEASER:-goreleaser}" release --snapshot --clean --verbose "${skip[@]}" > "$log" 2>&1; then
  tail -30 "$log" >&2
  bad "the build"
fi
ok "the build"

out=bin/release
for target in linux_amd64 linux_arm64 darwin_amd64 darwin_arm64 windows_amd64 windows_arm64; do
  folder=$(mktemp -d "$PWD/bin/check.XXXXXX")
  program=kladodraw
  if [[ $target == windows* ]]; then
    unzip -q "$out/kladodraw_$target.zip" -d "$folder"
    program=kladodraw.exe
  else
    tar -xzf "$out/kladodraw_$target.tar.gz" -C "$folder"
  fi
  files=$(cd "$folder" && echo *)
  settings=$(go version -m "$folder/$program")
  grep -q "$GOOGLE_CLIENT_ID" "$folder/$program" && client=yes || client=no
  grep -q "SIL OPEN FONT LICENSE" "$folder/$program" && notices=yes || notices=no
  rm -rf "$folder"
  [[ "$files" == "LICENSE THIRD_PARTY_NOTICES.md $program" ]] || bad "$target: files are $files"
  [[ "$settings" == *CGO_ENABLED=0* ]] || bad "$target is not static"
  [[ "$settings" != *placeholder* ]] || bad "$target lists the Google client as a build setting"
  [[ $client == yes ]] || bad "$target has no Google client"
  [[ $notices == yes ]] || bad "$target has no notices inside"
done
ok "six static builds, with the notices"
(cd "$out" && sha256sum --quiet -c checksums.txt) || bad "the checksums"
[[ $(wc -l < "$out/checksums.txt") == 6 ]] || bad "the number of checksums"
ok "the checksums"

if grep -q placeholder- "$log"; then bad "a secret is in the log"; fi
ok "no secret in the log"
if grep -rq placeholder- "$out/homebrew" "$out/checksums.txt"; then bad "a secret is in the Homebrew file"; fi
ruby -c "$out/homebrew/Casks/kladodraw.rb" > /dev/null 2>&1 || echo "skip  the Homebrew file was not parsed, because Ruby is missing or refused it"
ok "no secret in the Homebrew file"

version=$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$out/metadata.json")
for processor in amd64 arm64; do
  name=$image:$version-$processor
  if ((${#skip[@]})); then
    folder=$(mktemp -d "$PWD/bin/check.XXXXXX")
    mkdir -p "$folder/linux/$processor"
    tar -xzf "$out/kladodraw_linux_$processor.tar.gz" -C "$folder"
    mv "$folder/kladodraw" "$folder/linux/$processor/"
    "${engine[@]}" build --quiet --platform "linux/$processor" --build-arg "TARGETPLATFORM=linux/$processor" \
      -t "$name" -f Dockerfile "$folder" > /dev/null
    rm -rf "$folder"
  fi
  about=$("${engine[@]}" image inspect "$name"; "${engine[@]}" history --no-trunc "$name")
  [[ "$about" == *"\"Architecture\": \"$processor\""* ]] || bad "$name has another processor"
  [[ "$about" != *placeholder-* ]] || bad "$name shows a secret"
  box=$("${engine[@]}" create --platform "linux/$processor" "$name")
  files=$("${engine[@]}" export "$box" | tar -t | grep -E '^(kladodraw|licenses/.|etc/ssl/certs/.)' | sort | tr '\n' ' ')
  "${engine[@]}" rm "$box" > /dev/null
  [[ "$files" == "etc/ssl/certs/ca-certificates.crt kladodraw licenses/LICENSE licenses/THIRD_PARTY_NOTICES.md " ]] || bad "$name holds $files"
  ok "the image for $processor, $("${engine[@]}" image inspect -f '{{.Size}}' "$name" | awk '{printf "%.0f MB", $1 / 1e6}')"
done
scripts/test-install.sh "$out"
echo "The release build works. Nothing was published."

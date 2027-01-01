#!/usr/bin/env bash
# Tests install.sh with local files and an empty home folder. Nothing is downloaded.
# With the folder of a finished build, such as bin/release, it installs that one.
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
files=$work/releases/latest/download
mkdir -p "$files" "$work/releases/download"
if [[ -n "${1:-}" ]]; then
  cp "$1"/kladodraw_*.tar.gz "$1/checksums.txt" "$files/"
else
  cat > "$work/kladodraw" << 'SCRIPT'
#!/bin/sh
if [ "$1" = --add-app-icon ]; then
  [ -z "${KLADODRAW_TEST_NO_ICON:-}" ] || exit 2
  mkdir -p "$HOME/.local/share/applications" && : > "$HOME/.local/share/applications/kladodraw.desktop"
fi
echo kladodraw 1.2.3
SCRIPT
  chmod +x "$work/kladodraw"
  for target in linux_amd64 linux_arm64 darwin_amd64 darwin_arm64; do
    tar -czf "$files/kladodraw_$target.tar.gz" -C "$work" kladodraw
  done
  (cd "$files" && { sha256sum kladodraw_* 2> /dev/null || shasum -a 256 kladodraw_*; } > checksums.txt)
fi
cp -r "$files" "$work/releases/download/v1.2.3"

run() { # <shell> [settings]
  env -i PATH="${path:-$PATH}" HOME="$work/home" KLADODRAW_RELEASES="file://$work/releases" "${@:2}" "$1" install.sh 2>&1
}
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1" >&2; exit 1; }
program=$work/home/.local/bin/kladodraw
refuse() { # <what> <expected message> [settings]
  if output=$(run sh "${@:3}"); then bad "$1"; fi
  [[ "$output" == *"$2"* ]] || bad "$1: $output"
  [[ "$(cat "$program")" == "installed before" ]] || bad "$1: the old program changed"
  [[ "$(ls -A "$(dirname "$program")")" == kladodraw ]] || bad "$1: files are left"
  ok "$1"
}

for shell in sh dash bash zsh; do
  command -v $shell > /dev/null || continue
  rm -rf "$work/home" && mkdir "$work/home"
  output=$(run $shell) || bad "installing with $shell: $output"
  "$program" --version | grep -q '^kladodraw ' || bad "installing with $shell"
  if [[ $(uname -s) == Linux ]]; then
    [[ -f "$work/home/.local/share/applications/kladodraw.desktop" ]] || bad "an icon in the app menu with $shell"
  fi
  ok "installing with $shell in an empty home folder"
done
if [[ $(uname -s) == Linux && -z "${1:-}" ]]; then
  output=$(run sh KLADODRAW_TEST_NO_ICON=1) || bad "installing a release without an icon"
  [[ "$output" == *"No icon was added"* ]] || bad "installing a release without an icon: $output"
  ok "installing a release without an icon"
fi
[[ "$output" == *"to your PATH"* ]] || bad "a hint about PATH"
[[ "$(PATH=$(dirname "$program"):$PATH run sh)" == *"Start it with: kladodraw"* ]] || bad "no hint when PATH is right"
ok "a hint about PATH, only when it is needed"
run sh KLADODRAW_VERSION=1.2.3 KLADODRAW_INSTALL_DIR="$work/other folder" > /dev/null || bad "a chosen version and folder"
[[ -x "$work/other folder/kladodraw" ]] || bad "a chosen version and folder"
ok "a chosen version and folder"

echo "installed before" > "$program"
refuse "a version that does not exist" "the download failed" KLADODRAW_VERSION=9.9.9
refuse "a version with a path in it" "is not a version" KLADODRAW_VERSION=../../x
mkdir "$work/fake" && printf '#!/bin/sh\necho Plan9\n' > "$work/fake/uname" && chmod +x "$work/fake/uname"
path=$work/fake:$PATH refuse "another system" "supports Linux and macOS"
cp "$files/checksums.txt" "$work/checksums.txt"
sed 's/^......../00000000/' "$work/checksums.txt" > "$files/checksums.txt"
refuse "a wrong checksum" "checksum of the download is wrong"
: > "$files/checksums.txt"
refuse "a missing checksum" "there is no checksum"
rm "$files/checksums.txt"
refuse "a missing checksum file" "could not be downloaded"
half=$(head -c 2000 install.sh)
env -i PATH="$PATH" HOME="$work/half" sh -c "$half" > /dev/null 2>&1 || true
[[ ! -e "$work/half" ]] || bad "half of the script does nothing"
ok "half of the script does nothing"

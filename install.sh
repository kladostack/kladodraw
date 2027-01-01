#!/bin/sh
# Installs Kladodraw on Linux and macOS, without root.
#
#   KLADODRAW_VERSION      a release such as v1.2.3, instead of the newest one
#   KLADODRAW_INSTALL_DIR  the folder for the program, instead of ~/.local/bin
set -eu

fail() {
  echo "Kladodraw was not installed: $1" >&2
  exit 1
}

# Everything is in a function, so that a download that was cut off does nothing.
main() {
  # Only the tests replace this address.
  releases=${KLADODRAW_RELEASES:-https://github.com/kladostack/kladodraw/releases}
  folder=${KLADODRAW_INSTALL_DIR:-$HOME/.local/bin}
  version=${KLADODRAW_VERSION:-latest}

  case $(uname -s) in
    Linux) system=linux ;;
    Darwin) system=darwin ;;
    *) fail "this script supports Linux and macOS. Get another file from $releases" ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) processor=amd64 ;;
    aarch64 | arm64) processor=arm64 ;;
    *) fail "there is no build for the processor $(uname -m)" ;;
  esac
  case $version in
    latest) files=$releases/latest/download ;;
    *[!0-9A-Za-z.-]*) fail "\"$version\" is not a version" ;;
    v*) files=$releases/download/$version ;;
    *) files=$releases/download/v$version ;;
  esac
  command -v curl > /dev/null || fail "curl is missing"
  if command -v sha256sum > /dev/null; then
    sum="sha256sum"
  elif command -v shasum > /dev/null; then
    sum="shasum -a 256"
  else
    fail "sha256sum or shasum is needed to check the download"
  fi

  archive=kladodraw_${system}_$processor.tar.gz
  temp=$(mktemp -d)
  trap 'rm -rf "$temp"' EXIT
  trap 'exit 1' HUP INT TERM
  echo "Downloading $archive"
  curl -fsSL -o "$temp/$archive" "$files/$archive" || fail "the download failed"
  curl -fsSL -o "$temp/checksums.txt" "$files/checksums.txt" || fail "the checksums could not be downloaded"

  want=$(awk -v name="$archive" '$2 == name { print $1 }' "$temp/checksums.txt")
  got=$($sum "$temp/$archive" | cut -d ' ' -f 1)
  [ -n "$want" ] || fail "there is no checksum for $archive"
  [ "$want" = "$got" ] || fail "the checksum of the download is wrong"

  tar -xzf "$temp/$archive" -C "$temp" kladodraw || fail "the download cannot be unpacked"
  mkdir -p "$folder" || fail "the folder $folder cannot be created"
  # A rename replaces a running program safely, and never leaves half of one.
  new=$folder/.kladodraw-new-$$
  if ! { cp "$temp/kladodraw" "$new" && chmod 755 "$new" && mv -f "$new" "$folder/kladodraw"; }; then
    rm -f "$new"
    fail "the folder $folder cannot be written"
  fi

  echo "Installed $("$folder/kladodraw" --version) in $folder"
  # Older releases cannot do this, and a server needs no icon.
  if [ "$system" = linux ]; then
    if "$folder/kladodraw" --add-app-icon > /dev/null 2>&1; then
      echo "Kladodraw is in your app menu now."
    else
      echo "No icon was added to the app menu."
    fi
  fi
  case :$PATH: in
    *:"$folder":*) echo "Start it with: kladodraw" ;;
    *) echo "Start it with: $folder/kladodraw" && echo "To start it as \"kladodraw\", add $folder to your PATH." ;;
  esac
}

main

#!/bin/sh
# Tries Kladodraw in Docker. It stops with Ctrl+C.
#
# Needs: Docker, run by the system.
#
# Values you may change:
#   $HOME/Drawings   the folder that holds your drawings
set -eu

# Create both folders first. The container engine might create them as root.
mkdir -p "$HOME/Drawings" "$HOME/.config/kladodraw-docker"

docker run --rm \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw

#!/bin/sh
# Runs Kladodraw in Podman in the background, with a link that stays the same.
#
# Needs: Podman, used without root.
#
# Values you may change:
#   $HOME/Drawings   the folder that holds your drawings
set -eu

# Create both folders first. The container engine might create them as root.
mkdir -p "$HOME/Drawings" "$HOME/.config/kladodraw-docker"

podman run -d --name kladodraw \
  --userns=keep-id \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw \
  --session-token-file=/data/session-token

# The log shows the link to open. Keep the link to yourself.
sleep 2
podman logs kladodraw

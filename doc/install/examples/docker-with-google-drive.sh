#!/bin/sh
# Runs Kladodraw in Docker in the background, and remembers the Google sign-in.
#
# Needs: Docker, run by the system.
#
# Values you may change:
#   $HOME/Drawings   the folder that holds your drawings
#
# The sign-in to Google Drive is kept in ~/.config/kladodraw-docker/google-token.
# That file is not encrypted.
set -eu

# Create both folders first. The container engine might create them as root.
mkdir -p "$HOME/Drawings" "$HOME/.config/kladodraw-docker"

docker run -d --name kladodraw \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw \
  --session-token-file=/data/session-token \
  --google-token-file=/data/google-token

# The log shows the link to open. Keep the link to yourself.
sleep 2
docker logs kladodraw

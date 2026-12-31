# Sets "engine" to the command for containers. Other scripts read this file.
#
# It is Docker when that is running, and Podman otherwise. To choose, set ENGINE,
# such as ENGINE=podman, ENGINE="sudo podman", or ENGINE="sudo docker".
if [[ -n "${ENGINE:-}" ]]; then
  read -ra engine <<< "$ENGINE"
elif docker info > /dev/null 2>&1; then
  engine=(docker)
elif command -v podman > /dev/null; then
  engine=(podman)
else
  echo "Docker is not running, and Podman is not installed." >&2
  exit 1
fi
if [[ "${engine[*]}" == *podman* ]]; then is_podman=yes; else is_podman=no; fi

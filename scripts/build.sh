#!/usr/bin/env bash
# Builds bin/kladodraw with Google Drive. Build the page first.
#
# Needs the JSON file of a Google OAuth client of the type "Desktop app". Its path
# is the first argument, or ~/.config/kladodraw-build/google-client.json. Keep the
# file outside this repository. Its values are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."

client=${1:-$HOME/.config/kladodraw-build/google-client.json}
if [[ ! -r "$client" ]]; then
  echo "The Google client file cannot be read. Use \"go build\" for a build without Google Drive." >&2
  exit 1
fi
value() {
  node -e '
    const client = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).installed ?? {};
    const value = client[process.argv[2]] ?? "";
    if (!/^[\w.-]+$/.test(value)) process.exit(1);
    process.stdout.write(value);
  ' "$client" "$1" 2>/dev/null || { echo "The file is not the client of a Desktop app." >&2; return 1; }
}
id=$(value client_id)
secret=$(value client_secret)

# Without -trimpath, the binary would also list the values as build settings.
package=github.com/kladostack/kladodraw/internal/google
CGO_ENABLED=0 go build -trimpath -ldflags "-X $package.clientID=$id -X $package.clientSecret=$secret" -o bin/kladodraw .
echo "Built bin/kladodraw with Google Drive."

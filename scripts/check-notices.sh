#!/usr/bin/env bash
# Fails when a copyright line of the drawing engine was changed or removed, or when
# a Go module is missing in the notices.
# scripts/upstream-notices.txt holds the lines as they were published.
set -euo pipefail
cd "$(dirname "$0")/.."

failed=0
while IFS= read -r entry; do
  file="web/packages/${entry%%:*}"
  line=${entry#*:}
  if ! grep -qxF -- "$line" "$file"; then
    echo "Missing in $file: $line" >&2
    failed=1
  fi
done < scripts/upstream-notices.txt
while read -r module; do
  if ! grep -q -- "^## Go module $module\b" THIRD_PARTY_NOTICES.md; then
    echo "Missing in THIRD_PARTY_NOTICES.md: $module" >&2
    failed=1
  fi
done < <(sed -nE 's/^(require )?\s*([a-z0-9.]+\/\S+) v[0-9].*/\2/p' go.mod)
[[ $failed == 0 ]] && echo "Notice check passed."
exit $failed

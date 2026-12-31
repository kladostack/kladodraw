#!/usr/bin/env bash
# Fails when a copyright line of the drawing engine was changed or removed.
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
[[ $failed == 0 ]] && echo "Notice check passed."
exit $failed

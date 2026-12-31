#!/usr/bin/env bash
# Fails when the name of the original project appears outside licence notices, the
# import script, and the module that opens its files. Checks the built page too.
set -euo pipefail
cd "$(dirname "$0")/.."

name=excalidraw
allowed='^(THIRD_PARTY_NOTICES\.md|scripts/(import-upstream\.sh|check-names\.sh|upstream-notices\.txt|licenses/[^/]+)|web/packages/(LICENSE|laser-pointer/LICENSE)|web/src/compat/original-format\.ts|web/dist/THIRD_PARTY_NOTICES\.txt)$'
# Images saved by the original project. They prove that such files open.
allowed_images='^web/packages/kladodraw/tests/fixtures/(smiley_embedded_v2|test_embedded_v1)\.png$'

files() {
  git ls-files -z --cached --others --exclude-standard
  if [[ -d web/dist ]]; then find web/dist -type f -print0; fi
}

found=$(files | tr '\0' '\n' | grep -i "$name" || true) # file names
while IFS= read -r file; do
  if [[ "$file" =~ $allowed || "$file" =~ $allowed_images ]]; then
    continue
  fi
  # Copyright lines stay as published. In the built page, the exact strings of
  # the compatibility module are expected, and nothing else is.
  rest=$(perl -ne '
    next if /copyright|trademark of/i && $ARGV !~ m{^web/dist/};
    if ($ARGV =~ m{^web/dist/assets/.*\.js$}) {
      s{(["\x27`])(?:\.?excalidraw(?:lib)?|excalidraw(?:-api)?/clipboard|(?:payload-type:)?application/vnd\.excalidraw(?:lib)?\+json)\1}{}g;
      s{\\\.excalidraw\(lib\)\?\$/i}{}g;
    }
    print "$1\n" while /(.{0,40}excalidraw.{0,40})/gi;
  ' "$file" | head -3)
  if [[ -n "$rest" ]]; then
    found+=$'\n'"$file: $rest"
  fi
done < <(files | xargs -0 grep -lai "$name" --)

if [[ -n "$found" ]]; then
  printf 'The name of the original project appears in:\n%s\n' "$found" >&2
  exit 1
fi
echo "Name check passed."

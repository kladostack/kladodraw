#!/usr/bin/env bash
# Copies the drawing engine from its pinned release into web/packages, renames
# it, and applies our patches. The result is committed, so only run this to move
# to a newer release or after changing a patch.
#
#   scripts/import-upstream.sh              replace web/packages
#   scripts/import-upstream.sh --base DIR   write the renamed copy without our
#                                           patches to DIR, to create a patch
set -euo pipefail

TAG=v0.18.1
COMMIT=a2ec2889babf7d2295469c6d90ebe77fae57df84
REPO=https://github.com/excalidraw/excalidraw
LASER=1.3.1
LASER_SHA1=7c40836598e8e6ad91f01057883ed8b88fb9266c

root=$(cd "$(dirname "$0")/.." && pwd)
cache="$root/dist/upstream"
out="$root/web/packages"
patches=true
if [[ "${1:-}" == --base ]]; then
  mkdir -p "$2"
  out=$(cd "$2" && pwd)
  patches=false
fi

# --- fetch ------------------------------------------------------------------
src="$cache/$TAG"
if [[ ! -d "$src" ]]; then
  mkdir -p "$cache"
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" "$REPO" "$src"
fi
if [[ "$(git -C "$src" rev-parse HEAD)" != "$COMMIT" ]]; then
  echo "The tag $TAG no longer points to the pinned commit." >&2
  exit 1
fi
laser="$cache/laser-pointer-$LASER"
if [[ ! -d "$laser" ]]; then
  tgz="$cache/laser-pointer.tgz"
  curl -fsSL -o "$tgz" \
    "https://registry.npmjs.org/@excalidraw/laser-pointer/-/laser-pointer-$LASER.tgz"
  echo "$LASER_SHA1  $tgz" | sha1sum -c --quiet
  mkdir -p "$laser"
  tar -xzf "$tgz" -C "$laser" --strip-components=1 --no-same-permissions \
    --mode=u+rwX --delay-directory-restore package/src package/LICENSE package/package.json
  chmod -R u+rwX "$laser"
fi

# --- copy -------------------------------------------------------------------
stage=$(mktemp -d "$cache/stage.XXXXXX")
trap 'rm -rf "$stage"' EXIT
git -C "$src" archive HEAD packages setupTests.ts LICENSE | tar -x -C "$stage" --strip-components=0
mv "$stage"/packages/* "$stage"/ && rmdir "$stage/packages"
mkdir "$stage/laser-pointer"
cp -r "$laser/src" "$laser/LICENSE" "$laser/package.json" "$stage/laser-pointer/"

# What we do not use: text-to-diagram and AI features, the online library, the
# original logo, and packaging files.
engine="$stage/excalidraw"
rm -rf "$engine"/components/{TTDDialog,DiagramToCodePlugin} "$engine/data/ai" \
  "$engine"/components/{PublishLibrary,LibraryMenuBrowseButton,ExcalidrawLogo}.* \
  "$engine"/mermaid*.ts "$engine/tests/MermaidToExcalidraw.test.tsx" \
  "$engine/tests/__snapshots__/MermaidToExcalidraw.test.tsx.snap" \
  "$engine/tests/helpers/mocks.ts" \
  "$engine/fonts/ComicShanns/ComicShanns-Regular.sfd" "$engine/env.cjs"
rm -f "$stage"/*/{README.md,CHANGELOG.md,tsconfig.json,.gitignore} "$engine/locales/README.md"

# Every copyright line as it was published. scripts/check-notices.sh compares.
notices=$(cd "$stage" && grep -rniI "copyright\|trademark of" . \
  --include='*.ts' --include='*.tsx' --include='*.scss' --include=LICENSE |
  sed -E 's/^([^:]+):[0-9]+:/\1:/; s/^\.\///; s/^excalidraw\//kladodraw\//' | LC_ALL=C sort)

# --- rename -----------------------------------------------------------------
# Licence files and copyright lines are skipped. Links to numbered issues become
# plain references, and the original web address becomes a reserved one.
find "$stage" -type f ! -name LICENSE -print0 | xargs -0 grep -lIiZ excalidraw |
  xargs -0 perl -i -pe '
    next if /copyright|trademark of/i;
    s{https?://github\.com/excalidraw/excalidraw/(?:pull|issues)/(\d+)[\w\#-]*}{upstream #$1}g;
    s{excalidraw\.com}{kladodraw.example}g;
    s{Excalidraw}{Kladodraw}g;
    s{EXCALIDRAW}{KLADODRAW}g;
    s{excalidraw}{kladodraw}g;
  '
find "$stage" -depth -iname '*excalidraw*' -print0 | while IFS= read -r -d '' path; do
  name=$(basename "$path" | sed 's/Excalidraw/Kladodraw/g; s/excalidraw/kladodraw/g')
  mv "$path" "$(dirname "$path")/$name"
done

# Package files keep only what an npm workspace needs.
node - "$stage" <<'JS'
const fs = require("fs");
const path = require("path");
const root = process.argv[2];
const unused = new Set([
  "@kladodraw/laser-pointer",
  "@kladodraw/mermaid-to-kladodraw",
  "@kladodraw/random-username",
  "cross-env",
  "sass",
]);
for (const dir of fs.readdirSync(root)) {
  const file = path.join(root, dir, "package.json");
  if (!fs.existsSync(file)) {
    continue;
  }
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  const dependencies = Object.fromEntries(
    Object.entries(pkg.dependencies ?? {}).filter(([name]) => !unused.has(name)),
  );
  const slim = { name: pkg.name, private: true, license: pkg.license, type: "module", dependencies };
  fs.writeFileSync(file, `${JSON.stringify(slim, null, 2)}\n`);
}
JS

# --- patch and install ------------------------------------------------------
if $patches; then
  for patch in "$root"/scripts/patches/*.patch; do
    [[ -e "$patch" ]] || continue
    echo "Applying $(basename "$patch")"
    patch -d "$stage" -p1 --no-backup-if-mismatch -s < "$patch"
  done
  printf '%s\n' "$notices" > "$root/scripts/upstream-notices.txt"
fi
find "$out" -mindepth 1 -delete
cp -r "$stage"/. "$out"/
echo "Imported $TAG into $out"

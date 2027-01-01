# Drawing engine

The engine in `web/packages` is a copy of an MIT project at a fixed version.
`scripts/import-upstream.sh` downloads it, renames it, and applies our patches from
`scripts/patches`. The original project is named in
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

Keep code of our own in `web/src`. Change the engine only when there is no other way.

## Change the engine

An import replaces the whole folder, so every change has to be a patch.

1. Edit the file in `web/packages`, and run `npm run test:engine`.
2. Write a renamed copy without patches with
   `scripts/import-upstream.sh --base <folder>`, and apply the existing patches to it.
3. Save the difference between that copy and `web/packages` as a patch in
   `scripts/patches`. Use one patch per purpose. Paths start with `a/` and `b/`.
4. Run `scripts/import-upstream.sh` and then `npm install` in the `web` folder. The
   result must be the same as your edit.

## Licenses

The import never changes license files and copyright lines, and neither should you.
`scripts/check-names.sh` fails when the name of the original project appears anywhere
except in the notices, the import script, and the module that opens its files.

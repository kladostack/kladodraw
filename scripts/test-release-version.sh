#!/usr/bin/env bash
# Tests release-version.sh in a temporary repository, with a stand-in for GitHub.
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/release-version.sh

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin" "$work/labels" "$work/repository"
# Answers with the labels in the file of a commit. The file "broken" makes it fail.
cat > "$work/bin/gh" << 'SCRIPT'
#!/bin/sh
commit=${2%/pulls}
[ ! -e "$LABELS/broken" ] || exit 1
cat "$LABELS/${commit##*/}" 2> /dev/null || true
SCRIPT
chmod +x "$work/bin/gh"
export PATH="$work/bin:$PATH" LABELS="$work/labels"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
cd "$work/repository"
git init -q -b main

merge() { # [labels]
  git commit -q --allow-empty -m change
  git update-ref refs/remotes/origin/main HEAD
  if (($#)); then printf '%s\n' "$@" > "$LABELS/$(git rev-parse HEAD)"; fi
}
bad() { echo "FAIL  $1" >&2; exit 1; }
gives() { # <what> <version> <previous> [options]
  output=$("$script" "${@:4}" 2> "$work/log") || bad "$1: $(cat "$work/log")"
  [[ "$output" == "version=$2"$'\n'"previous=$3" ]] || bad "$1: $output"
  echo "ok    $1"
}
refuses() { # <what> <expected message> [options]
  if output=$("$script" "${@:3}" 2> "$work/log"); then bad "$1: $output"; fi
  grep -qF -- "$2" "$work/log" || bad "$1: $(cat "$work/log")"
  [[ -z "$output" ]] || bad "$1: it printed $output"
  echo "ok    $1"
}

merge release:major
git tag v0.1.0-rc.1
gives "a merge before the first full release releases nothing" "" ""
refuses "a raised number before the first full release" "Give an exact version" --bump patch
gives "a second trial version on one commit" 0.1.0-rc.2 "" --version 0.1.0-rc.2
gives "the first full release, on the commit of a trial version" 0.1.0 "" --version 0.1.0
for wrong in "" 1.2 1.2.3.4 01.2.3 1.2.3- 1.2.3+4 '1.2.3;id' $'1.2.3\nx=y'; do
  refuses "a wrong version, $(printf %q "$wrong")" "is not a version" --version "$wrong"
done
refuses "an unknown option" "Use --bump" --force
git tag v0.1.0
gives "a re-run of the first release" 0.1.0 "" --version 0.1.0
first=$(git rev-parse HEAD)

merge release:none
gives "a merge that asks for no release" "" ""
merge release:none documentation
gives "several merges that ask for no release" "" ""
merge
gives "no label is a patch, also after merges without a release" 0.1.1 v0.1.0
merge release:none
gives "a merge without a release does not hide an earlier fix" 0.1.1 v0.1.0
merge documentation release:minor
gives "a minor label" 0.2.0 v0.1.0
merge release:patch
gives "a label of a merge whose run was skipped counts" 0.2.0 v0.1.0
merge release:major release:patch
gives "the highest label wins" 1.0.0 v0.1.0
merge release:none release:patch
gives "a size wins over release:none" 1.0.0 v0.1.0
touch "$LABELS/broken"
if "$script" > /dev/null 2>&1; then bad "labels that cannot be read stop the release"; fi
echo "ok    labels that cannot be read stop the release"
rm "$LABELS/broken"
gives "a patch by hand" 0.1.1 v0.1.0 --bump patch
gives "a minor by hand" 0.2.0 v0.1.0 --bump minor
gives "a major by hand" 1.0.0 v0.1.0 --bump major
refuses "an unknown level" "is not patch, minor, or major" --bump huge
gives "an exact version with a v" 0.3.0 v0.1.0 --version v0.3.0
refuses "a version older than the last release" "is not newer than v0.1.0" --version 0.0.9
refuses "a trial version of a finished release" "is not newer than v0.1.0" --version 0.1.0-rc.3

git tag v1.0.0-rc.1
gives "a trial version does not count as the last release" 1.0.0 v0.1.0
git tag v1.0.0
gives "a re-run keeps the version" 1.0.0 v0.1.0
gives "a re-run by hand keeps the version" 1.0.0 v0.1.0 --bump patch
refuses "a re-run of an older release" "is not newer than v1.0.0" --version 0.1.0

merge
refuses "a version on another commit" "already exists on another commit" --version 1.0.0
for number in 2 9 10; do git tag "v1.0.$number" && merge; done
gives "10 is newer than 9" 1.0.11 v1.0.10

git checkout -q HEAD~1~1
git tag -d v1.0.9 > /dev/null
gives "a late run releases nothing when a newer release has its commit" "" ""
refuses "a release by hand of an older commit" "already contains this commit" --version 2.0.0
git checkout -q "$first"
refuses "a late run of an older release" "is not newer than v1.0.10"
git commit -q --allow-empty -m "not merged"
refuses "a commit that is not on main" "is not on main" --bump patch

#!/usr/bin/env bash
# Decides the version that the current commit is released as. It only reads, and the
# release workflow creates the tag. Run "git fetch --tags" first.
#
#   scripts/release-version.sh                       after a merge, by its labels
#   scripts/release-version.sh --bump minor          patch, minor, or major
#   scripts/release-version.sh --version <version>   exactly this one, also a trial
#
# Prints "version" and "previous", the last full release before it. An empty version
# means that there is nothing to release. Without options it needs the GitHub CLI.
set -euo pipefail
export LC_ALL=C

say() { echo "$1" >&2; }
fail() { say "$1"; exit 1; }
nothing() { say "$1"; printf 'version=\nprevious=\n'; exit 0; }

number='(0|[1-9][0-9]*)'
full="$number\\.$number\\.$number"
# Trial versions, such as v1.0.0-rc.1, are not full releases.
releases() { git tag --list 'v*' "$@" | grep -E "^v$full\$" | sort -V || true; }
newer() { [[ "$1" != "$2" && "$(printf '%s\n' "$1" "$2" | sort -V | tail -1)" == "$1" ]]; }
# The highest release label in a list, or the given level when there is none.
highest() { # <level without a label> <labels>
  local level=$1 name
  for name in none patch minor major; do
    if grep -qx "release:$name" <<< "$2"; then level=$name; fi
  done
  echo "$level"
}

mode=merge level='' wanted=''
case "$#:${1:-}" in
  0:) ;;
  2:--bump) mode=bump level=$2 ;;
  2:--version) mode=version wanted=${2#v} ;;
  *) fail "Use --bump <level>, --version <version>, or no option." ;;
esac

commit=$(git rev-parse HEAD)
git merge-base --is-ancestor "$commit" origin/main || fail "$commit is not on main."
last=$(releases | tail -1)
here=$(releases --points-at "$commit" | tail -1)

case $mode in
  version)
    [[ "$wanted" =~ ^$full(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]] || fail "\"$wanted\" is not a version, such as 1.2.3 or 1.2.3-rc.1."
    tag=v$wanted
    ;;
  bump)
    [[ -n "$last" ]] || fail "There is no full release yet. Give an exact version."
    ;;
  merge)
    [[ -n "$last" ]] || nothing "There is no full release yet, so a merge releases nothing."
    if [[ -z "$here" ]]; then
      if git merge-base --is-ancestor "$commit" "$last"; then nothing "$last already contains this commit."; fi
      # Every merge since the last release counts, because GitHub may skip a waiting run.
      commits=$(git rev-list --first-parent "$last..$commit")
      levels=''
      for merge in $commits; do
        # A label that cannot be read stops the release, or it would get a wrong version.
        found=$(gh api "repos/${GITHUB_REPOSITORY:-kladostack/kladodraw}/commits/$merge/pulls" \
          --jq '.[] | select(.merged_at != null and .base.ref == "main") | .labels[].name')
        # Without a label a merge is a patch, so a forgotten label never hides a fix.
        levels+=release:$(highest patch "$found")$'\n'
      done
      level=$(highest none "$levels")
      [[ $level != none ]] || nothing "Every merge since $last has the label release:none, so there is nothing to release."
      say "The merges since $last raise the $level number."
    fi
    ;;
esac

if [[ $mode != version ]]; then
  if [[ -n "$here" ]]; then
    tag=$here
  else
    IFS=. read -r major minor patch <<< "${last#v}"
    case $level in
      major) tag=v$((major + 1)).0.0 ;;
      minor) tag=v$major.$((minor + 1)).0 ;;
      patch) tag=v$major.$minor.$((patch + 1)) ;;
      *) fail "\"$level\" is not patch, minor, or major." ;;
    esac
  fi
fi

# An older version would take the place of the newest one in Homebrew and "latest".
if [[ -n "$last" && "$tag" != "$last" ]]; then
  newer "${tag%%-*}" "$last" || fail "$tag is not newer than $last."
fi
if existing=$(git rev-parse -q --verify "refs/tags/$tag^{commit}"); then
  [[ "$existing" == "$commit" ]] || fail "$tag already exists on another commit."
  say "This commit already has the tag $tag, which stays."
elif [[ -n "$last" && "$(git rev-parse "$last^{commit}")" != "$commit" ]] && git merge-base --is-ancestor "$commit" "$last"; then
  fail "$last already contains this commit. Start the release from the newest one."
fi

previous=$(releases | { grep -vxF "$tag" || true; } | tail -1)
say "Version: ${tag#v}"
printf 'version=%s\nprevious=%s\n' "${tag#v}" "$previous"

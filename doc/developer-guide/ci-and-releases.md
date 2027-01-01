# CI and releases

Every pull request is tested, and every merge to `main` is a release, unless its label
is `release:none`. Nobody writes a version by hand, because the git tag is the version.

## The short version

1. Give the pull request one release label, `release:none`, `release:patch`,
   `release:minor`, or `release:major`. Without a label it is a patch.
2. Merge it. The tests run again, the next version is tagged, and everything is
   published. With `release:none`, only the tests run.
3. If a step fails, fix the cause and re-run the workflow. It keeps the version.

## Workflows

| Workflow | Starts with | What it does |
|---|---|---|
| `ci.yml` | A pull request, and the release workflow | Runs the tests, as listed in [Build and test](build-and-test.md#tests). It needs no secret, so it works for a fork too |
| `release.yml` | A merge to `main`, or by hand | Runs `ci.yml`, decides the version, creates the tag, and publishes |

A pull request publishes nothing. Runs of the release workflow on another branch do
nothing.

## Release labels

| Label | Example from 1.2.3 | Use it for |
|---|---|---|
| `release:none` | No release | A change to nothing that users install, such as documentation, tests, or CI |
| `release:patch`, or no label | `1.2.4` | A fix |
| `release:minor` | `1.3.0` | A new feature, flag, or setting |
| `release:major` | `2.0.0` | A change that breaks something for users, such as a removed or renamed flag or setting |

The last release is the newest full `v<version>` tag. Trial versions do not count. The
labels of every merge since then are read, and the highest one wins. When all of them
are `release:none`, nothing is released. These changes are part of the next release.

A size wins over `release:none` on the same pull request. Labels are read
after the tests, so a label that was corrected right after the merge still counts.

Before the first full release, a merge runs the tests and releases nothing.

## What a release does

1. The `test` jobs run on the merged commit.
2. The `version` job runs `scripts/release-version.sh`, and creates the tag.
3. The `release` job builds the page and runs GoReleaser with `.goreleaser.yaml`. It
   publishes the GitHub release with six builds and their checksums, the image for two
   processors, and the Homebrew file. The release notes list the pull requests since
   the last full release.
4. The same job signs the result, as described in [Signing](#signing).

To see what a merge of the current commit of `main` would release:

```sh
git fetch --tags origin main
scripts/release-version.sh
```

The script only reads. It asks GitHub for the labels through the GitHub CLI.

## Release by hand

Open **Actions**, choose **Release**, and click **Run workflow** on `main`.

| To get | Fill in |
|---|---|
| The first full release, or an exact version | `version`, such as `1.2.3` |
| A trial version | `version` with a suffix, such as `1.2.3-rc.1` |
| The next version | Leave `version` empty, and choose `bump` |

The version has to be newer than the last full release. A trial version is marked as a
pre-release. It does not become `latest` and does not reach Homebrew.

Pushing a tag by hand starts nothing.

## When a release fails

Fix the cause, and then click **Re-run failed jobs**.

| Where it failed | What the re-run does |
|---|---|
| A test, or before the tag was created | It releases normally |
| After the tag was created | It finds the tag on the commit, keeps the version, and replaces the files that were already published |

Finish a failed release before the next merge. Once a newer version exists, the older
one is refused, because it would take the place of the newest one in `latest` and
Homebrew. A fix that needs a commit gets a new version when it is merged.

| Message | What to do |
|---|---|
| `There is no full release yet` | Start the first release by hand with an exact version |
| `is not newer than` | Choose a newer version. For a re-run there is nothing to do, because a newer release exists |
| `already exists on another commit` | Choose another version |
| `already contains this commit` | Start the workflow again from the newest commit |
| GitHub refuses to create the tag | A maintainer creates the tag on the same commit by hand, and then re-runs the failed jobs |

## Several merges at once

Releases run one after another, and a running one is never cancelled. GitHub keeps only
the newest waiting run. That run releases every merge up to its commit in one version,
with the highest label of all of them. A waiting run that was started by hand can be
replaced by a merge too. Start it again in that case.

## Signing

The `release` job signs what it published, without a key that somebody has to keep. It
proves its identity to GitHub and Sigstore with a token that lasts a few minutes.

| What | GitHub build record | Cosign signature |
|---|---|---|
| Image, by its digest | Yes | Yes |
| Release files | Yes, one for each file | Through the signed `checksums.txt` |

Nothing is signed while the repository is private. GitHub does not offer build records
there, and Cosign writes the name of the repository to a public log that nobody can
edit. Keep that condition on every signing step.

[Check a download](../install/check-a-download.md) shows how users check a release.

## Secrets

Only the `release` job gets secrets, through the environment `release`.

| Secret | Use |
|---|---|
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | The Google client that is built into the app |
| `HOMEBREW_TAP_TOKEN` | Writes the new version to the Homebrew repository. Releases fail after it expires |

## Try it on your machine

| What | Command |
|---|---|
| The rules for versions | `scripts/test-release-version.sh` |
| The release build, without publishing | `scripts/test-release.sh`, after the page is built. Needs GoReleaser |

# AGENTS.md

Guide for coding agents working on Kladodraw. It holds the rules that keep
drawings safe and the project consistent. How to propose a change is in
[CONTRIBUTING.md](CONTRIBUTING.md).

## What this is

A local-first drawing app with a hand-drawn look. One Go binary serves the page
on the user's own machine and opens the browser. Drawings live in a folder the
user picks, or in the user's own Google Drive. There is no Kladodraw server.

```
browser page <- /api on 127.0.0.1 -> Go binary -> Store -> local folder
                                                        -> Google Drive
```

## Repository layout

```
main.go                    flags, start the server, open the browser
internal/server/           page, API, session token, Host and Origin checks
internal/store/            Store interface, local/ for a folder, and drive/ for Google Drive
internal/google/           Google sign-in, keychain, and Drive calls, and fake/ for tests
internal/folderlock/       keeps two running copies from writing at once
internal/config/           settings, shape library, icon sets, and backups of the user
internal/atomicfile/       writes that a crash cannot leave half done
internal/privatefile/      a secret in a file that only its owner can read
internal/platform/         browser, config folder, app icon, and drives by system
internal/update/           the version, and asking GitHub for a newer one
web/src/                   the page: dialogs, editor, autosave, file format
web/src/sync/              merging, and finding second files of sync tools
web/src/icons/             the icons panel, reading icon files, and icons made from shapes
web/src/links/             links between drawings, and the way back
web/src/compat/            opens files of the original project
web/packages/              the imported drawing engine, never edited by hand
web/e2e/                   end-to-end tests against the real binary
web/notices.ts             builds THIRD_PARTY_NOTICES.md
scripts/build.sh           builds the binary with Google Drive
scripts/release-version.sh decides the version of a release, from the labels
scripts/test-*.sh          tests for the image, the release, and install.sh
scripts/import-upstream.sh copies, renames, and patches the engine
scripts/patches/           our changes to the engine
scripts/licenses/          license texts that no package brings along
scripts/check-docs.sh      checks links, pictures, and examples in the docs
doc/                       install pages, user guide, and developer guide
install.sh                 installs a release on Linux and macOS
Dockerfile                 the image, from a binary that is already built
.goreleaser.yaml           everything that a release publishes
.github/workflows/         tests for each pull request, and the release with each merge
.github/ISSUE_TEMPLATE/     forms for bug reports and feature requests
```

`web/dist` and `bin` are build output.

## Commands

Go 1.26 and Node.js 24 or newer are needed. Commands that start with `npm` run
in the `web` folder. Run `npm ci` there first.

| Task | Command |
|---|---|
| Build the page | `npm run build` |
| Build the binary, after the page | `go build -o bin/kladodraw .` |
| Build it with Google Drive | `scripts/build.sh`, with the JSON file of a Google OAuth client. The script says where it goes |
| Run | `bin/kladodraw`, with `--no-browser` to only print the link and `--port` for a fixed port |
| Go tests | `go vet ./... && go test ./...` |
| Type check | `npm run typecheck` |
| Page tests | `npm run test:app` |
| Engine tests | `npm run test:engine` |
| End-to-end tests | `npx playwright install --only-shell chromium` once, then `npm run test:e2e` |
| Tests of the version rules | `scripts/test-release-version.sh` |
| Install script tests | `scripts/test-install.sh` |
| Image tests, after the page | `scripts/test-image.sh`, with Docker or Podman |
| Release build without publishing, after the page | `scripts/test-release.sh`. Needs GoReleaser |
| Name and notice checks | `scripts/check-names.sh` and `scripts/check-notices.sh` |
| Check the docs | `scripts/check-docs.sh`. The image tests run the container examples |
| Update the notices | `npm run notices` |
| Import the engine again | `scripts/import-upstream.sh`, then `npm install` |

To work on the page with live reload, run `bin/kladodraw --no-browser --port 8099`
and `npm run dev`. Open the printed link with the port of the dev server.

### Change the engine

Every change to `web/packages` is a patch, because an import replaces the folder.

1. Edit the file in `web/packages` and run the engine tests.
2. Write the renamed copy without patches with
   `scripts/import-upstream.sh --base <folder>`, and apply the existing patches
   to it.
3. Save the difference to `web/packages` as a patch in `scripts/patches`, one
   patch per purpose. Paths start with `a/` and `b/`.
4. Run `scripts/import-upstream.sh`. It must reproduce your edit.

## Hard rules

### Local first

- No server of ours, no telemetry, no analytics, and no CDN. Fonts and scripts
  ship inside the binary.
- The app contacts two outside services only. Google is contacted after the user
  connects Google Drive. GitHub is contacted when the user clicks **Check for
  updates**.
- The page itself connects to localhost only, and a content security policy
  enforces it. Calls to outside services go through the Go binary.
- Everything except Google Drive works offline.

### Localhost safety

- Listen on `127.0.0.1` by default. Only the Docker image listens on every
  address, and its documented command publishes the port on `127.0.0.1`.
- `--public-url` accepts an address of this machine only. Its port is used
  in the start link and added to the allowed `Host` values.
- Every API call needs the session token of the current run. Check `Host` and
  `Origin` too, because any website can send requests to localhost.
- `POST /open` is the one call without the token. Another start of the app uses it
  to show the running copy. It only opens the browser and returns nothing private.
  Another build can also make this copy stop, but only when it can write the
  settings of the user.
- File access stays inside the folder the user chose. Open files through
  `os.Root`, never by joining a path from a request.

### Starting and stopping

- A copy that opened the browser itself stops a few seconds after its last tab
  closes. It tries to upload waiting changes first.
- With `--no-browser`, which the Docker image sets, it runs until it is stopped.
- A tab that disappears without a message counts as open, because browsers unload
  tabs in the background.
- A start without flags shows the running copy, if it is the same build. Another
  build takes over. The old copy tells its pages to save first, and then stops.

### Where drawings are kept

- The user chooses **This computer** or **Google Drive** with one switch. This
  computer is the default.
- Each choice shows only its own place. Nothing about Google appears while the
  folder is in use, except where a link between drawings leads to Google Drive.
- Switching never moves or copies a drawing. A sign-in is asked for only when the
  user switches to Google Drive, or chooses or follows a link to it.
- Following a link to the other place switches there, after the linked drawing was
  found. When anything fails, the open drawing stays open.

### Never lose a drawing

- Check for a newer version before each save, and merge it.
- Write to a temporary file in the same folder, then rename it.
- Keep a backup before replacing a version that was not merged cleanly.
- A deleted shape stays deleted after a merge, unless the other side edited it.
- Without a common earlier version nobody knows what was deleted. Then keep every
  shape.
- After a merge, attached lines end at the saved spot on their shape.
- The image has no `/drawings` and no `/data`, so nobody saves work inside a
  container that is deleted later. It does not start without a mounted `/data`.
- Lock the folder between the version check and the write, because two copies of
  the app can run on it.
- A file that cannot be read is reported and left as it is. Never overwrite it.

### Secrets

A secret is any password, key, token, or credential. Here that includes Google
access and refresh tokens, the OAuth client secret, and the session token.

- A secret never enters a log, a drawing, an error message, a test fixture, a
  doc, or a commit. The start link is the one place that shows the session token.
- The link is printed in a terminal, or when the app did not open the browser. The
  app icon sends the output to the system log, so the link is left out there.
- The session token is new with each start and stays in memory. Docker users may
  keep it in a file with `--session-token-file`. It follows the same rules as the
  file for the Google sign-in.
- The refresh token is stored in the system keychain. Without a keychain it stays
  in memory. Docker users may choose a token file with `--google-token-file`. A
  file that others can read is refused, and is never used without the flag.
- The OAuth client id and secret are added at build time and never committed. They
  can be read from the binary, which is expected for a Desktop app client. They
  must not appear in a log, a build setting, or an image layer.
- Tests in CI need no secret. Only the release job gets one, through
  the environment `release`.
- Do not open, print, or copy a secret value. Tests use obvious placeholders.
- A secret found in the tree or the history is reported at once, without quoting
  it, and treated as exposed.
- Drawing contents and file names are private too. Never log them.

### Google access

- Request the `drive.file` scope and no other.
- Sign in with PKCE and a loopback redirect.
- Google has no conditional save. After each upload, look for a version that
  someone else saved in between, and merge it.
- A change is on the disk before it is uploaded. It stays there until Google has
  it, also after a restart or an expired sign-in.

### Licence notices

- The drawing engine is a renamed copy of an MIT project. Its copyright lines and
  licence text are never renamed, edited, or removed.
- Every shipped library and font is listed in `THIRD_PARTY_NOTICES.md` with its
  licence text, and the notices ship with the binary and the image.
- The name of the original project appears only in licence notices, the import
  script, and the file compatibility module.
- Read the licence of a new dependency before adding it. Do not add one with a
  copyleft, source-available, or missing licence without approval.

### Public naming

Names in code, comments, docs, examples, and commits never identify a person,
employer, team, internal host, or real account. Use placeholders such as
`example.com`. `LICENSE` names the copyright holder, and no other file does. The
project's own home, `github.com/kladostack/kladodraw`, is named where needed.
Release notes that GitHub generates may name the GitHub accounts of contributors.

### Commits and pull requests

This covers branch names, commit messages, pull requests, issues, comments, and
release notes, as well as the files in a commit.

- Say what changed and why it helps the project. Leave out personal information,
  private discussions, and internal planning.
- Check the full diff and the message before each commit.

### Contracts

- The `.kladodraw` file format, the command flags, and the configuration keys are
  public contracts. Change them only when the change is asked for.
- A newer version always opens files saved by an older one.
- Unknown fields in a drawing are kept when it is saved.

### Versions

The git tag is the version, and the build reads it from there. Never write a
release number into the code or the docs. An install command that pins a version
uses `<version>`.

Each merge to `main` is a release, and CI creates the tag. A pull request carries one
label, `release:none`, `release:patch`, `release:minor`, or `release:major`. Without
one it is a patch. Use `release:none` when nothing changes that users install, such as
for docs, tests, or CI. Before the first full release, a merge releases nothing.

The release workflow can also be started by hand with an exact version. A version
with a suffix, such as `-rc.1`, is a trial. It does not become the newest one or reach
Homebrew. The signing steps run in a public repository only.

## Boundaries

- Local folders and Google Drive implement one `Store` interface. The page and
  the merge code never ask which one is in use. Only links between drawings name a
  store, because they can lead to the other one.
- Code that differs by operating system sits behind a small interface. That
  covers opening the browser, the config folder, and the keychain.
- GitHub actions are pinned to a commit, and base images to a digest.
- The binary builds with `CGO_ENABLED=0` for Linux, macOS, and Windows, on amd64
  and arm64. Do not add a dependency that breaks this.
- Our own code stays outside the imported engine. A needed change to the engine is
  a small separate patch, so that a newer version can still be imported.

## Code style

- Keep changes small. One change has one purpose.
- Comments are short and explain intent or a trade-off that is not obvious.
- Match the patterns already in the file.
- Behaviour that varies by type or state is a typed table read through one helper.
- Hover and selection never change the geometry of a drawing.

## Tests

- Run the tests for what you changed before you finish.
- A change to saving, merging, or file access needs a test for the failure case.
- Tests use temporary folders and a fake Google Drive, never a real account.
- Never lower a coverage floor or weaken a test to make it pass.
- Check a change to the page in a production build as well as the dev server.

## Docs

Docs change in the same change as the behaviour. Describe what works today, and
never present a planned feature as available. The writing rules are in
[CONTRIBUTING.md](CONTRIBUTING.md#documentation).

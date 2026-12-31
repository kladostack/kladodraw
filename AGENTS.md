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

## Status

The project is at its start and holds no code yet. Add the repository layout and
the build, test, and run commands here in the change that creates them. List
only what exists.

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
- Every API call needs the session token of the current run. Check `Host` and
  `Origin` too, because any website can send requests to localhost.
- File access stays inside the folder the user chose. Open files through
  `os.Root`, never by joining a path from a request.

### Never lose a drawing

- Check for a newer version before each save, and merge it.
- Write to a temporary file in the same folder, then rename it.
- Keep a backup before replacing a version that was not merged cleanly.
- A deleted shape stays deleted after a merge, unless the other side edited it.
- A file that cannot be read is reported and left as it is. Never overwrite it.

### Secrets

A secret is any password, key, token, or credential. Here that includes Google
access and refresh tokens, the OAuth client secret, and the session token.

- A secret never enters a log, a drawing, an error message, a test fixture, a
  doc, or a commit. The start link is the one place that shows the session token.
- The refresh token is stored in the system keychain. Without a keychain it stays
  in memory. Docker users may choose a token file with owner-only access.
- The OAuth client id and secret are added at build time and never committed.
- Do not open, print, or copy a secret value. Tests use obvious placeholders.
- A secret found in the tree or the history is reported at once, without quoting
  it, and treated as exposed.
- Drawing contents and file names are private too. Never log them.

### Google access

- Request the `drive.file` scope and no other.
- Sign in with PKCE and a loopback redirect.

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

## Boundaries

- Local folders and Google Drive implement one `Store` interface. The page and
  the merge code never ask which one is in use.
- Code that differs by operating system sits behind a small interface. That
  covers opening the browser, the config folder, and the keychain.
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

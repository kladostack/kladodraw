<p align="center">
  <img src="web/public/logo.svg" alt="" width="96">
</p>

<h1 align="center">Kladodraw</h1>

<p align="center">
  <a href="doc/README.md">Documentation</a> ·
  <a href="doc/install/README.md">Install</a> ·
  <a href="https://github.com/kladostack/kladodraw/releases">Releases</a>
</p>

Kladodraw is a drawing app with a hand-drawn look that runs on your own computer.
It is one small program for Linux, macOS, and Windows, and you draw in your
browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="doc/images/editor-dark.png">
  <img src="doc/images/editor-light.png" alt="The system design of a photo sharing service in Kladodraw, with servers, a queue, and a database in a hand-drawn look">
</picture>

## What it does

- **Your drawings are files.** They live in a folder that you choose, or in your
  own Google Drive.
- **It saves by itself.** Earlier versions are kept as backups, and you can go back
  to them.
- **You can share a drawing.** When two people change it, Kladodraw merges both
  sets of changes.
- **Arrows stay attached.** Move a shape, and its arrows follow.
- **You bring your own icons.** Load SVG and PNG files, and drag them into any
  drawing.
- **It works offline.** Only Google Drive needs a connection.

## Why it exists

Many drawing tools on the web keep your work on someone else's server. Kladodraw
has no server and no account of its own. It contains no tracking, and it contacts
two outside services only. Google is contacted after you sign in to Google Drive.
GitHub is contacted when you click **Check for updates**. The
[privacy page](doc/user-guide/privacy.md) has the details.

## Quick start

On Linux or macOS, this installs the newest release into `~/.local/bin`. It needs
`curl`, and it does not need root.

```sh
curl -fsSL https://raw.githubusercontent.com/kladostack/kladodraw/main/install.sh | sh
```

Then start it:

```sh
~/.local/bin/kladodraw
```

Your browser opens. Choose a folder for your drawings, click **New drawing**, and
draw.

There are other ways to install it.

| Way | Systems |
|---|---|
| [Install script](doc/install/install-script.md) | Linux and macOS |
| [Direct download](doc/install/direct-download.md) | Linux, macOS, and Windows |
| [Homebrew](doc/install/homebrew.md) | Linux and macOS |
| [Docker or Podman](doc/install/containers.md) | Linux |

## Good to know

- **Linux is the main platform today.** The builds for macOS and Windows are early
  versions. Your system may ask you to confirm the first start, and the [install
  pages](doc/install/README.md) show how. Please
  [open an issue](https://github.com/kladostack/kladodraw/issues) when something does
  not work.
- **Google Drive is a preview.** If Google does not let you sign in, keep your
  drawings in a folder. It can be one that a sync tool shares between computers.
- **Changes of other people appear after a few seconds.** There are no live cursors.

## Check a download

Each release is signed by the workflow that built it. With the
[GitHub CLI](https://cli.github.com), you can check a file that you downloaded:

```sh
gh attestation verify kladodraw_linux_amd64.tar.gz --repo kladostack/kladodraw
```

[Check a download](doc/install/check-a-download.md) has the other ways, and the command
for the image.

## Documentation

The [documentation](doc/README.md) covers installing, using, and building
Kladodraw.

## Contributing and security

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to propose a change. Please report
a security problem privately, as described in [SECURITY.md](SECURITY.md).

## License

Kladodraw is published under the [MIT License](LICENSE). Its drawing engine is a
renamed and changed copy of another MIT project.
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) names that project, and every
library and font that ships with the app.

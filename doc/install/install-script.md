# Install script

The script works on Linux and macOS. It finds the right file for your computer,
checks its checksum, and places the program in `~/.local/bin`. On Linux it also adds
Kladodraw to your app menu.

You need `curl`. You do not need root.

## Install or update

```sh
curl -fsSL https://raw.githubusercontent.com/kladostack/kladodraw/main/install.sh | sh
```

The last lines look like this:

```
Installed kladodraw <version> in /home/you/.local/bin
Kladodraw is in your app menu now.
Start it with: kladodraw
```

When `~/.local/bin` is not in your `PATH`, the script says so and prints the full
path to use instead.

## Options

Set a variable in front of `sh` to change what the script does.

| Variable | Meaning | Default |
|---|---|---|
| `KLADODRAW_VERSION` | The release to install | The newest one |
| `KLADODRAW_INSTALL_DIR` | The folder for the program | `~/.local/bin` |

This example installs a chosen release. Replace `<version>` with one from the
[list of releases](https://github.com/kladostack/kladodraw/releases).

```sh
curl -fsSL https://raw.githubusercontent.com/kladostack/kladodraw/main/install.sh | KLADODRAW_VERSION="<version>" sh
```

This example installs into another folder:

```sh
curl -fsSL https://raw.githubusercontent.com/kladostack/kladodraw/main/install.sh | KLADODRAW_INSTALL_DIR="$HOME/bin" sh
```

## Remove

On Linux, remove the app from the menu first:

```sh
~/.local/bin/kladodraw --remove-app-icon
```

Then delete the program:

```sh
rm ~/.local/bin/kladodraw
```

Your drawings and settings stay. [Files and
settings](../user-guide/files-and-settings.md) says where they are.

# Homebrew

Homebrew works on macOS and Linux. Installing Kladodraw with it is not tested yet on
either system.

## Install

```sh
brew install --cask kladostack/tap/kladodraw
```

With this full name, Homebrew trusts only Kladodraw and nothing else from the same
source.

Check that it works:

```sh
kladodraw --version
```

On Linux, you can add Kladodraw to your app menu:

```sh
kladodraw --add-app-icon
```

On macOS, the app is not signed by Apple, so macOS may block it. If you trust the
download, allow it with this command:

```sh
xattr -d com.apple.quarantine "$(command -v kladodraw)"
```

## Another version

Homebrew installs the newest release only. Use the [install
script](install-script.md) or the [direct download](direct-download.md) for another
one.

## Update

```sh
brew update
brew upgrade --cask kladodraw
```

## Remove

On Linux, run `kladodraw --remove-app-icon` first if you added the icon.

```sh
brew uninstall --cask kladodraw
```

Your drawings and settings stay. [Files and
settings](../user-guide/files-and-settings.md) says where they are.

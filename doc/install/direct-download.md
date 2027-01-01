# Direct download

Each release on the
[releases page](https://github.com/kladostack/kladodraw/releases/latest) has one file
per system.

| System | Intel or AMD | ARM |
|---|---|---|
| Linux | `kladodraw_linux_amd64.tar.gz` | `kladodraw_linux_arm64.tar.gz` |
| macOS | `kladodraw_darwin_amd64.tar.gz` | `kladodraw_darwin_arm64.tar.gz` |
| Windows | `kladodraw_windows_amd64.zip` | `kladodraw_windows_arm64.zip` |

A Mac with an Apple chip needs the ARM file.

The steps below compare the checksum. [Check a download](check-a-download.md) shows how
to check the signature too.

## Linux

This example is for an Intel or AMD processor. For ARM, replace `amd64` with
`arm64`.

1. Download the file and the checksums:

   ```sh
   curl -fLO https://github.com/kladostack/kladodraw/releases/latest/download/kladodraw_linux_amd64.tar.gz
   curl -fLO https://github.com/kladostack/kladodraw/releases/latest/download/checksums.txt
   ```

2. Check the download. The answer must end with `OK`.

   ```sh
   sha256sum --check --ignore-missing checksums.txt
   ```

3. Unpack the program into a folder in your `PATH`:

   ```sh
   mkdir -p ~/.local/bin
   tar -xzf kladodraw_linux_amd64.tar.gz -C ~/.local/bin kladodraw
   ```

4. Check that it works:

   ```sh
   ~/.local/bin/kladodraw --version
   ```

5. Add it to your app menu, if you like:

   ```sh
   ~/.local/bin/kladodraw --add-app-icon
   ```

## macOS

1. Download the file for your Mac and `checksums.txt` from the releases page.
2. Open a terminal in the download folder, and compare the checksum with the line
   in `checksums.txt`. This example is for an Apple chip:

   ```sh
   shasum -a 256 kladodraw_darwin_arm64.tar.gz
   grep darwin_arm64 checksums.txt
   ```

3. Unpack the program:

   ```sh
   mkdir -p ~/.local/bin
   tar -xzf kladodraw_darwin_arm64.tar.gz -C ~/.local/bin kladodraw
   ```

4. Start it with `~/.local/bin/kladodraw`.

The app has no Apple signature, so macOS may block the first start. After you checked
the download in step 2, allow it with this command:

```sh
xattr -d com.apple.quarantine ~/.local/bin/kladodraw
```

## Windows

1. Download the ZIP file for your computer and `checksums.txt` from the releases
   page.
2. Open PowerShell in the download folder, and compare the checksum with the line
   in `checksums.txt`. Capital letters make no difference.

   ```powershell
   Get-FileHash kladodraw_windows_amd64.zip
   Select-String windows_amd64 checksums.txt
   ```

3. Unpack the ZIP file into a folder that you keep.
4. Open `kladodraw.exe`.

The app has no Windows signature, so Windows may show a warning before the first start.
After you checked the download in step 2, you can confirm it.

## Another version

The commands above load the newest release. For another one, replace
`latest/download` in the address with `download/<version>`, such as in this
command:

```sh
curl -fLO "https://github.com/kladostack/kladodraw/releases/download/<version>/kladodraw_linux_amd64.tar.gz"
```

## Update

Repeat the steps with the new file. It replaces the old program.

## Remove

On Linux, run `~/.local/bin/kladodraw --remove-app-icon` first if you added the
icon. Then delete the program. Your drawings and settings stay. [Files and
settings](../user-guide/files-and-settings.md) says where they are.

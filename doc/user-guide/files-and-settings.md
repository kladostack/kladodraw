# Files and settings

## Where everything is kept

Your drawings are in the folder that you chose, or in Google Drive. Everything else is
in one settings folder.

| System | Settings folder |
|---|---|
| Linux | `~/.config/kladodraw` |
| macOS | `~/Library/Application Support/kladodraw` |
| Windows | `%AppData%\kladodraw` |
| Container | The `kladodraw` folder inside the one that you mount as `/data` |

On Linux, `XDG_CONFIG_HOME` changes the place.

| In the settings folder | What it is |
|---|---|
| `config.json` | The folder of your drawings, the last drawing, and the theme |
| `library.json` | Your shape library |
| `icons` | Your icon sets |
| `backups` | The [backups](merging-and-backups.md) of your drawings |
| `drive` | The address of your Google account, and copies of your drawings in Google Drive |

The sign-in to Google Drive is not in this folder. It is in the keychain of your
system.

## Remove everything

1. If you use Google Drive, [sign out](google-drive.md#sign-out) first. This uploads
   the last changes and removes the sign-in from the keychain.
2. Stop Kladodraw, and remove it as described on the
   [page of your installation](../install/README.md).
3. Delete the settings folder. **This also deletes all backups, icon sets, and the
   library.**

Your drawings stay in their folder.

## Command options

You do not need any option for normal use.

| Option | Meaning | Default |
|---|---|---|
| `--no-browser` | Print the link without opening the browser. Kladodraw then runs until you stop it | Off |
| `--port` | The port to use | Any free port |
| `--add-app-icon` | Add Kladodraw to the app menu, on Linux only | |
| `--remove-app-icon` | Remove it from the app menu | |
| `--version` | Print the version | |
| `--help` | List all options | |

These options are made for a [container](../install/containers.md).

| Option | Meaning | Default |
|---|---|---|
| `--listen` | The address to listen on. The image sets it. Do not change it elsewhere, because others could then reach the port | `127.0.0.1` |
| `--public-url` | The address that you open, when the container publishes another port. Only `http://127.0.0.1` and `http://localhost` work, each with a port | |
| `--session-token-file` | Keep the secret part of the link in this file, so that the link stays the same | A new link with each start |
| `--google-token-file` | Keep the sign-in to Google Drive in this file | The keychain |

The two files are not encrypted. Kladodraw refuses a file that other users can read.

This example always uses the same port and does not open the browser:

```sh
kladodraw --no-browser --port 8099
```

It prints a link that starts with `http://127.0.0.1:8099/`. The link gives access to
your drawings, so do not share it.

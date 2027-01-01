# Docker or Podman

The image is `ghcr.io/kladostack/kladodraw`. It runs on Intel, AMD, and ARM
processors, and was tested on Linux. Docker Desktop on macOS and Windows was not
tested.

A container differs from the normal app in these points:

- It cannot open your browser. It prints a link, and you open it.
- It sees only the folders that you mount.
- It runs until you stop it, also when you close the last tab.
- It has no keychain, so it forgets the sign-in to Google Drive unless you ask it
  to keep it.

Run it on your own computer only. Kladodraw has no user accounts and no HTTPS, so it
is not made for a server or a shared network.

## Start it in the background

This is for Docker:

```sh
mkdir -p "$HOME/Drawings" "$HOME/.config/kladodraw-docker"
docker run -d --name kladodraw \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw \
  --session-token-file=/data/session-token
```

Podman without root needs one more option, `--userns=keep-id`:

```sh
mkdir -p "$HOME/Drawings" "$HOME/.config/kladodraw-docker"
podman run -d --name kladodraw \
  --userns=keep-id \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw \
  --session-token-file=/data/session-token
```

Then show the link. With Podman, write `podman` in place of `docker` here and in the
commands below.

```sh
docker logs kladodraw
```

```
Kladodraw is running. Press Ctrl+C to stop it.
Open this link if the browser does not open:
http://127.0.0.1:8080/#token=<token>
```

Open the link in your browser. Choose the folder `/drawings`, which is your
`Drawings` folder, and click **Use this folder**.

The link gives access to your drawings, so do not share it. You can bookmark it,
because `--session-token-file` keeps it the same after a restart. For a new link,
delete the file `session-token` in `~/.config/kladodraw-docker` and restart the
container.

## Everyday commands

| Task | Command |
|---|---|
| Show the link | `docker logs kladodraw` |
| Stop it | `docker stop kladodraw` |
| Start it again | `docker start kladodraw` |
| Remove the container. Your drawings stay | `docker rm -f kladodraw` |

## What each option does

| Option | Meaning |
|---|---|
| `-p 127.0.0.1:8080:8080` | Opens the port on your computer only. Keep the `127.0.0.1` |
| `-v "$HOME/Drawings:/drawings:z"` | The folder with your drawings |
| `-v "$HOME/.config/kladodraw-docker:/data:z"` | Settings, backups, icons, and copies of drawings in Google Drive. Kladodraw does not start without it |
| `--user` | Makes the files belong to you. See the next section |

Create both folders before the first start. The engine might otherwise create them
as root, and then Kladodraw cannot write to them.

Keep the settings folder of the container apart from the one of the normal app. They
see your drawings under different paths.

### The user

The right option depends on the engine.

| Engine | Options |
|---|---|
| Docker | `--user "$(id -u):$(id -g)"` |
| Podman without root | `--userns=keep-id --user "$(id -u):$(id -g)"` |
| Docker in rootless mode | `--user 0:0`. In this mode, root in the container is your own user |

### SELinux

Fedora, Red Hat Enterprise Linux, and some other systems protect folders with
SELinux. The `:z` at the end of each `-v` option lets containers use the folder. It
changes the SELinux label of everything in that folder, so never mount your whole
home folder this way. On systems without SELinux, `:z` does nothing.

## Use another port

When port 8080 is taken, change the first number of `-p`. Tell Kladodraw about it
with `--public-url`, or the page does not open. This example for Docker uses port
9000:

```sh
docker run -d --name kladodraw \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:9000:8080 \
  -v "$HOME/Drawings:/drawings:z" \
  -v "$HOME/.config/kladodraw-docker:/data:z" \
  ghcr.io/kladostack/kladodraw \
  --public-url=http://127.0.0.1:9000 \
  --session-token-file=/data/session-token
```

## Use Google Drive

You can sign in to [Google Drive](../user-guide/google-drive.md) as in the normal
app. The sign-in is forgotten when the container stops. To keep it, add this option
at the end of the command:

```
--google-token-file=/data/google-token
```

The file is **not encrypted**. Everyone who can read it can use the files that
Kladodraw may see in your Google Drive. Kladodraw creates it for your user only, and
refuses a file that other users can read.

## Examples

Each file is complete. Download one, read it, and run it with `sh`.

| Example | Use it to |
|---|---|
| [docker-minimal.sh](examples/docker-minimal.sh) | Try Kladodraw in Docker |
| [podman-minimal.sh](examples/podman-minimal.sh) | Try Kladodraw in Podman |
| [docker-background.sh](examples/docker-background.sh) | Keep it running in Docker, without an open terminal |
| [podman-background.sh](examples/podman-background.sh) | Keep it running in Podman, without an open terminal |
| [docker-with-google-drive.sh](examples/docker-with-google-drive.sh) | Remember the sign-in to Google Drive in Docker |
| [podman-with-google-drive.sh](examples/podman-with-google-drive.sh) | Remember the sign-in to Google Drive in Podman |

## Update

Load the new image, remove the old container, and then run your `docker run` command
again. Your drawings and settings are in the mounted folders, so they stay.

```sh
docker pull ghcr.io/kladostack/kladodraw
docker rm -f kladodraw
```

To use a chosen version, write `ghcr.io/kladostack/kladodraw:<version>`. The version
of an image has no `v` in front.

## When something does not work

**The port is in use, the container is missing, or the image is old.** You may have
used both `podman` and `sudo podman`. They keep separate containers and images. Look
in both places:

```sh
podman ps -a
sudo podman ps -a
```

Then remove the one that you do not want, and keep using the same command. An alias
can hide the `sudo`. In most shells, `type podman` shows it.

**Permission denied.** Check who owns the two folders with `ls -ld`. They have to
belong to you. Then check the options in [The user](#the-user) and in
[SELinux](#selinux).

**The name is already in use.** A container with this name exists. Start it with
`docker start kladodraw`, or remove it with `docker rm -f kladodraw`.

**The page is not connected to the running app.** The link is from an earlier start.
Get the new one with `docker logs kladodraw`. The last link in the log is the
current one.

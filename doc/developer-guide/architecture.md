# Architecture

Kladodraw is one Go program. It serves a page on the user's computer and opens the
browser. The page draws, and the program reads and writes files.

```
browser page  <- /api on 127.0.0.1 ->  Go program  ->  Store  ->  local folder
                                                              ->  Google Drive
```

## Parts

| Part | Job |
|---|---|
| `main.go` | Flags, start and stop |
| `internal/server` | The page, the API, and the checks of each request |
| `internal/store` | The `Store` interface, with one package for a folder and one for Google Drive |
| `internal/google` | Sign-in, keychain, and calls to Google Drive |
| `internal/config` | Settings, library, icon sets, and backups |
| `internal/platform` | What differs by operating system |
| `web/src` | The page, with its dialogs, editor, and autosave |
| `web/src/sync` | Merging |
| `web/src/links` | Links between drawings, and the way back |
| `web/src/icons` | Icon sets, and icons that are made from shapes |
| `web/packages` | The imported [drawing engine](drawing-engine.md) |

The page and the merge code never ask which store is in use. Links between drawings are
the exception, because they can lead from one store to the other. They use the calls
below `/api/storages`, which name the store and work without switching to it. Code for
one operating system sits behind a small interface.

## Saving

1. The page saves about a second after the last change. It names the version that it
   replaces.
2. The store refuses the save when a newer version exists. The page then reads the
   newer version, merges it, and saves again.
3. The store writes a temporary file in the same folder and renames it, so a crash
   never leaves half a file. The folder is locked during the check and the write.

The merge compares three versions by shape, which are the last common one and the two
new ones. This is how it knows that a missing shape was deleted and not added.
[Merging and backups](../user-guide/merging-and-backups.md) lists the results.

With Google Drive, a save goes to the disk first, and a worker uploads it. Google has
no way to refuse an upload when a newer version exists. So the worker looks for a
version that was saved in between after each upload, and has the page merge it.

## Protecting the local address

Any website can send requests to a port on the user's computer. These checks keep them
out:

- The app listens on `127.0.0.1`. Only the image listens on all addresses, inside its
  container.
- Each API call needs a token that is new with every start. It reaches the page in the
  part of the link after `#`, which browsers do not send.
- The `Host` and `Origin` headers are checked.
- Files are opened through `os.Root`, so a request cannot leave the chosen folder.
- A content security policy lets the page connect to the app only.

`POST /open` is the one call without a token. A second start uses it to show the
running copy. It opens the browser and returns nothing private.

## File format

A `.kladodraw` file is JSON with `"type": "kladodraw"`, a list of shapes, and the
images. The format is a public contract. A newer version opens every older file, and
fields that a version does not know are kept when it saves.

Two features keep their data in the `customData` of a shape. A version that does not
know them shows a normal shape or picture.

| Field | Meaning |
|---|---|
| `linkedDrawing.name` | The file name of the linked drawing |
| `linkedDrawing.storage` | `folder` or `drive`, when the linked drawing is in the other place. Otherwise it is left out |
| `linkedDrawing.part` | `group` when the link belongs to the whole group, and `label` for a text that was added below an object |
| `shapeIcon.outer` | The ID of the outer shape of an icon that was made from shapes |
| `shapeIcon.shown` | The stroke, the background, and the other properties that the picture shows |
| `shapeIcon.file` | The ID of that picture |

An icon made from shapes is an image with an SVG file, and the SVG file holds the
original shapes. The chosen properties are in the normal fields of the image, such as
`strokeColor`. When they differ from `shapeIcon.shown`, the page draws the picture
again from the original shapes. The ID of a picture is a hash of its content, so two
copies of the app reach the same result.

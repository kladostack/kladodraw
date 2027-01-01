# Drawings on this computer

With **This computer** selected, drawings are files in a folder that you choose. Each
drawing is one file that ends with `.kladodraw`, and its pictures are inside.

## The folder

Click the name of the drawing and then **Change folder** to use another folder. Your
drawings are not moved. Kladodraw shows the files in the folder itself, and not the
ones in its subfolders.

You can copy, move, back up, and delete the files like any others. When the open file
changes, Kladodraw notices it within a few seconds.

If a file cannot be read, Kladodraw tells you and leaves the file as it is.

## Share a folder

You can put the folder on a network drive, or in a folder that a sync tool keeps the
same on several computers. Each person runs Kladodraw on their own computer. Sharing
was tested with two running copies on one folder. It was not tested with each sync
tool or kind of network drive.

Changes of other people appear when the tool has brought the new file to your
computer. Kladodraw [merges](merging-and-backups.md) them with yours.

### Second files

When both sides change a file at the same time, some sync tools keep two files, such
as these:

```
Garden.kladodraw
Garden (conflicted copy).kladodraw
```

Kladodraw notices the second file and offers to merge it. Click **Merge** to bring
both together and remove the second file, or **Not now** to leave it. Nobody can know
which shapes were deleted in this case, so every shape is kept. Delete the ones that
you do not want.

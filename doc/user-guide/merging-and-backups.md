# Merging and backups

Two people can change the same drawing, in a shared folder or in Google Drive.
Kladodraw brings both sets of changes together, and keeps a backup when it has to
choose.

## How changes are merged

Kladodraw looks for a newer version while a drawing is open and before each save. It
compares shape by shape.

| What happened | Result |
|---|---|
| You changed one shape, and the other person another one | Both changes are kept |
| One of you added a shape | It is kept |
| One of you deleted a shape that the other did not change | It is deleted |
| One of you deleted a shape that the other changed | It is kept |
| You both changed the same shape | One version is kept in the drawing, and the other one goes to the backups |

In the last case, Kladodraw shows a message such as **1 shape was also changed
somewhere else. Your version was kept.** Click **Show backups** to see the other
version.

## Go back to a backup

Choose **Backups** in the menu. Each backup shows when and why it was made.

- **Open as a copy** opens it as a new drawing, so you can compare both.
- **Restore** puts it in place of the current version. The current version is backed
  up first.

Kladodraw makes a backup before your first change after opening a drawing, before
shapes are removed by someone else, and around each merge that is not clear. For each
drawing it keeps the 10 newest routine backups, and the 10 newest ones from
conflicts, second files, and restores.

Backups are kept on your computer only, also for drawings in Google Drive. They do not
replace a backup of your computer.

## When a drawing cannot be saved

Kladodraw shows **Not saved** and a message. Keep the tab open, because it holds your
changes.

| Button | What it does |
|---|---|
| **Try again** | Saves again, such as after you connected a drive |
| **Save mine as a copy** | Saves your version as a new drawing |
| **Download my version** | Saves your version through the browser, also when the folder is gone |

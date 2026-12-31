package config

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/kladostack/kladodraw/internal/atomicfile"
	"github.com/kladostack/kladodraw/internal/store"
)

const (
	backupsFolder = "backups"
	backupTime    = "20060102T150405.000Z"
	keptBackups   = 10
)

// ErrBackup reports a backup that cannot exist.
var ErrBackup = errors.New("invalid backup")

// backupGroups says which backups push each other out. A backup made as a
// routine never replaces one that holds the other side of a conflict.
var backupGroups = map[string]string{
	"opened":   "routine",
	"removed":  "routine",
	"conflict": "safety",
	"merge":    "safety",
	"copy":     "safety",
	"restore":  "safety",
}

type Backup struct {
	ID     string    `json:"id"`
	Time   time.Time `json:"time"`
	Reason string    `json:"reason"`
}

var backupID = regexp.MustCompile(`^(\d{8}T\d{6}\.\d{3}Z)-([a-z]+)$`)

func parseBackup(id string) (Backup, bool) {
	parts := backupID.FindStringSubmatch(id)
	if parts == nil || backupGroups[parts[2]] == "" {
		return Backup{}, false
	}
	made, err := time.Parse(backupTime, parts[1])
	return Backup{ID: id, Time: made, Reason: parts[2]}, err == nil
}

// backupFolder is separate for each drawing. The title is only there for people
// who look into the folder.
func backupFolder(folder, name string) string {
	sum := sha256.Sum256([]byte(folder + "\x00" + name))
	title := []rune(strings.TrimSuffix(name, store.Extension))
	safe := strings.Map(func(r rune) rune {
		if r < ' ' || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		return r
	}, string(title[:min(len(title), 40)]))
	return path.Join(backupsFolder, safe+"-"+hex.EncodeToString(sum[:8]))
}

// Backups lists the backups of a drawing, the newest first.
func (d *Dir) Backups(folder, name string) ([]Backup, error) {
	backups := []Backup{}
	entries, err := fs.ReadDir(d.root.FS(), backupFolder(folder, name))
	if errors.Is(err, fs.ErrNotExist) {
		return backups, nil
	}
	for _, entry := range entries {
		id, isDrawing := strings.CutSuffix(entry.Name(), store.Extension)
		if backup, ok := parseBackup(id); isDrawing && ok {
			backups = append(backups, backup)
		}
	}
	slices.SortFunc(backups, func(a, b Backup) int { return strings.Compare(b.ID, a.ID) })
	return backups, err
}

func (d *Dir) Backup(folder, name, id string) ([]byte, error) {
	if _, ok := parseBackup(id); !ok {
		return nil, ErrBackup
	}
	return d.root.ReadFile(path.Join(backupFolder(folder, name), id+store.Extension))
}

// SaveBackup keeps a version of a drawing, and removes the oldest ones.
func (d *Dir) SaveBackup(folder, name, reason string, data []byte) error {
	if backupGroups[reason] == "" {
		return ErrBackup
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	target := backupFolder(folder, name)
	if err := d.root.MkdirAll(target, 0o700); err != nil {
		return err
	}
	err := atFreeTime(time.Now().UTC(), reason, func(file string) error {
		return atomicfile.Create(d.root, path.Join(target, file), data, 0o600)
	})
	if err != nil {
		return err
	}
	d.removeOldBackups(folder, name)
	return nil
}

// atFreeTime moves on by a millisecond while a backup of that time exists.
func atFreeTime(made time.Time, reason string, use func(file string) error) error {
	for {
		err := use(made.Format(backupTime) + "-" + reason + store.Extension)
		if !errors.Is(err, fs.ErrExist) {
			return err
		}
		made = made.Add(time.Millisecond)
	}
}

// removeOldBackups may fail, because too many backups do no harm.
func (d *Dir) removeOldBackups(folder, name string) {
	backups, err := d.Backups(folder, name)
	if err != nil {
		return
	}
	kept := map[string]int{}
	for _, backup := range backups {
		group := backupGroups[backup.Reason]
		if kept[group]++; kept[group] > keptBackups {
			_ = d.root.Remove(path.Join(backupFolder(folder, name), backup.ID+store.Extension))
		}
	}
}

// MoveBackups follows a drawing that got a new name.
func (d *Dir) MoveBackups(folder, from, to string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	source, target := backupFolder(folder, from), backupFolder(folder, to)
	backups, err := d.Backups(folder, from)
	if err != nil || source == target || len(backups) == 0 {
		return err
	}
	if err := d.root.MkdirAll(target, 0o700); err != nil {
		return err
	}
	// One by one, because an earlier drawing may have left backups there.
	for _, backup := range backups {
		err := atFreeTime(backup.Time, backup.Reason, func(file string) error {
			return atomicfile.Rename(d.root, path.Join(source, backup.ID+store.Extension), path.Join(target, file))
		})
		if err != nil {
			return err
		}
	}
	_ = d.root.Remove(source)
	d.removeOldBackups(folder, to)
	return nil
}

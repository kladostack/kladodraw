package config

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

const (
	folder = "/drawings"
	plan   = "Plan.kladodraw"
)

func openDir(t *testing.T) (*Dir, string) {
	t.Helper()
	path := t.TempDir()
	dir, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dir.Close() })
	return dir, path
}

func save(t *testing.T, dir *Dir, name, reason, content string) {
	t.Helper()
	if err := dir.SaveBackup(folder, name, reason, []byte(content)); err != nil {
		t.Fatal(err)
	}
}

func list(t *testing.T, dir *Dir, name string) []Backup {
	t.Helper()
	backups, err := dir.Backups(folder, name)
	if err != nil {
		t.Fatal(err)
	}
	return backups
}

func TestRoutineBackupsNeverRemoveAConflict(t *testing.T) {
	dir, _ := openDir(t)
	save(t, dir, plan, "conflict", "other side")
	for range 3 * keptBackups {
		save(t, dir, plan, "opened", "routine")
	}
	backups := list(t, dir, plan)
	if len(backups) != keptBackups+1 {
		t.Fatalf("%d backups", len(backups))
	}
	oldest := backups[len(backups)-1]
	if data, err := dir.Backup(folder, plan, oldest.ID); err != nil || string(data) != "other side" || oldest.Reason != "conflict" {
		t.Fatalf("%q, %v, %v", data, oldest, err)
	}
}

func TestTheNewestBackupsAreKept(t *testing.T) {
	dir, _ := openDir(t)
	save(t, dir, plan, "conflict", "oldest")
	for range keptBackups {
		save(t, dir, plan, "restore", "newer")
	}
	for _, backup := range list(t, dir, plan) {
		if backup.Reason == "conflict" {
			t.Fatal("the oldest backup is still there")
		}
	}
}

func TestBackupsFollowARename(t *testing.T) {
	dir, _ := openDir(t)
	save(t, dir, "New.kladodraw", "conflict", "of an earlier drawing")
	save(t, dir, plan, "conflict", "mine")
	if err := dir.MoveBackups(folder, plan, "New.kladodraw"); err != nil {
		t.Fatal(err)
	}
	if len(list(t, dir, plan)) != 0 || len(list(t, dir, "New.kladodraw")) != 2 {
		t.Fatal("the backups did not move")
	}
}

func TestBackupsStayInTheirFolder(t *testing.T) {
	dir, path := openDir(t)
	if err := os.WriteFile(filepath.Join(path, "secret.kladodraw"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"", "../../secret", "20260101T000000.000Z-other", "20260101T000000.000Z-conflict/../x"} {
		if _, err := dir.Backup(folder, plan, id); !errors.Is(err, ErrBackup) {
			t.Errorf("%q: %v", id, err)
		}
	}
	if err := dir.SaveBackup(folder, plan, "../x", nil); !errors.Is(err, ErrBackup) {
		t.Errorf("reason: %v", err)
	}
	save(t, dir, `../..\up.kladodraw`, "conflict", "x")
	entries, err := os.ReadDir(filepath.Join(path, backupsFolder))
	if err != nil || len(entries) != 1 {
		t.Fatalf("%v, %v", entries, err)
	}
}

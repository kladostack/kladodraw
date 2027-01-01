package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTheRunningCopyIsRemembered(t *testing.T) {
	folder := t.TempDir()
	dir, err := Open(folder)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	if port := dir.Running(); port != 0 {
		t.Errorf("port %d before a start", port)
	}
	if err := dir.SaveRunning(8099); err != nil || dir.Running() != 8099 {
		t.Errorf("port %d, %v", dir.Running(), err)
	}
	dir.RemoveRunning(8098) // an older copy stops later
	if dir.Running() != 8099 {
		t.Error("the entry of another copy is gone")
	}
	dir.RemoveRunning(8099)
	for _, content := range []string{"", "{", `{"port":-1}`, `{"port":70000}`, `{"port":"a"}`} {
		if err := os.WriteFile(filepath.Join(folder, runningFile), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		if port := dir.Running(); port != 0 {
			t.Errorf("%q: port %d", content, port)
		}
	}
}

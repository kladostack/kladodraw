package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSettingsSurviveARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "kladodraw")
	dir, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := dir.Update(func(s *Settings) { s.Folder = "/drawings" }); err != nil {
		t.Fatal(err)
	}
	_ = dir.Close()
	again, err := Open(path)
	if err != nil || again.Settings().Folder != "/drawings" {
		t.Fatalf("settings = %+v, %v", again.Settings(), err)
	}
	_ = again.Close()
}

func TestUnknownSettingsAreKept(t *testing.T) {
	path := t.TempDir()
	file := filepath.Join(path, settingsFile)
	if err := os.WriteFile(file, []byte(`{"folder":"/a","later":{"x":1}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	dir, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	if err := dir.Update(func(s *Settings) { s.Theme = "dark" }); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(file)
	if !strings.Contains(string(data), `"later"`) || !strings.Contains(string(data), `"dark"`) {
		t.Fatalf("settings file holds %s", data)
	}
}

func TestUnreadableSettingsAreLeftAlone(t *testing.T) {
	path := t.TempDir()
	file := filepath.Join(path, settingsFile)
	if err := os.WriteFile(file, []byte(`{"folder":`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); err == nil {
		t.Fatal("Open worked")
	}
	if data, _ := os.ReadFile(file); string(data) != `{"folder":` {
		t.Fatalf("settings file was changed to %s", data)
	}
}

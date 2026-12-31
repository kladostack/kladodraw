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

func TestTheAccountStaysInItsFolder(t *testing.T) {
	dir, path := openDir(t)
	if data, err := dir.Account(); data != nil || err != nil {
		t.Fatalf("account = %s, %v", data, err)
	}
	if err := dir.SaveAccount([]byte(`{"id":"1"}`)); err != nil {
		t.Fatal(err)
	}
	if data, err := dir.Account(); string(data) != `{"id":"1"}` || err != nil {
		t.Fatalf("account = %s, %v", data, err)
	}
	for _, account := range []string{"", "..", "a/b", `a\b`, "../../a"} {
		if root, err := dir.OpenCopies(account); err == nil {
			_ = root.Close()
			t.Errorf("opened the copies of %q", account)
		}
	}
	root, err := dir.OpenCopies("123")
	if err != nil {
		t.Fatal(err)
	}
	_ = root.Close()
	if info, err := os.Stat(filepath.Join(path, "drive", "123")); err != nil || !info.IsDir() {
		t.Fatal("the folder is missing")
	}
	if err := dir.RemoveAccount(); err != nil {
		t.Fatal(err)
	}
	if data, _ := dir.Account(); data != nil {
		t.Fatal("the account is still there")
	}
}

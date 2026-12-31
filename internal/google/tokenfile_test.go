package google

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func useTokenFile(t *testing.T, path string) error {
	t.Helper()
	before := tokens
	t.Cleanup(func() { tokens = before })
	return UseTokenFile(path)
}

func skipWithoutPermissions(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no such permissions, so the file is refused there")
	}
}

func TestTheTokenFileKeepsTheSignInForItsOwnerOnly(t *testing.T) {
	skipWithoutPermissions(t)
	path := filepath.Join(t.TempDir(), "google-token")
	if err := useTokenFile(t, path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err == nil {
		t.Error("the file exists before a sign-in")
	}
	if err := errors.Join(tokens.Set("1", "placeholder-one"), tokens.Set("2", "placeholder-two")); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("permissions %v, %v", info.Mode().Perm(), err)
	}
	// The next start reads it again.
	if err := useTokenFile(t, path); err != nil {
		t.Fatal(err)
	}
	if got, err := tokens.Get("1"); got != "placeholder-one" || err != nil {
		t.Errorf("the first account is not signed in: %v", err)
	}
	if _, err := tokens.Get("3"); !errors.Is(err, errNoToken) {
		t.Errorf("an unknown account: %v", err)
	}
	if err := errors.Join(tokens.Delete("1"), tokens.Delete("2"), tokens.Delete("2")); err != nil {
		t.Fatal(err)
	}
	if entries, _ := os.ReadDir(filepath.Dir(path)); len(entries) != 0 {
		t.Errorf("files are left after signing out: %v", entries)
	}
}

func TestAnUnsafeTokenFileIsRefusedAndLeftAlone(t *testing.T) {
	skipWithoutPermissions(t)
	const saved = `{"google-drive-1":"placeholder"}`
	for name, prepare := range map[string]func(path string) error{
		"readable by others": func(path string) error {
			return errors.Join(os.WriteFile(path, []byte(saved), 0o600), os.Chmod(path, 0o644))
		},
		"not ours": func(path string) error { return os.WriteFile(path, []byte("placeholder"), 0o600) },
		"a link": func(path string) error {
			return errors.Join(os.WriteFile(path+"2", []byte(saved), 0o600), os.Symlink(path+"2", path))
		},
		"a folder": func(path string) error { return os.Mkdir(path, 0o700) },
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "google-token")
			if err := prepare(path); err != nil {
				t.Fatal(err)
			}
			before, _ := os.ReadFile(path)
			err := useTokenFile(t, path)
			if err == nil {
				t.Fatal("the file was accepted")
			}
			if strings.Contains(err.Error(), "placeholder") {
				t.Error("the error quotes the file")
			}
			if tokens.Set("1", "placeholder") == nil {
				t.Error("the sign-in counts as remembered")
			}
			if _, err := tokens.Get("1"); !errors.Is(err, errNoToken) {
				t.Errorf("the refused file is used: %v", err)
			}
			if after, _ := os.ReadFile(path); string(after) != string(before) {
				t.Error("the refused file was changed")
			}
		})
	}
	if useTokenFile(t, filepath.Join(t.TempDir(), "missing", "google-token")) == nil {
		t.Error("a missing folder was accepted")
	}
}

// Permissions that became open while the app runs must stop the next save.
func TestATokenFileThatBecameOpenIsNotUsed(t *testing.T) {
	skipWithoutPermissions(t)
	path := filepath.Join(t.TempDir(), "google-token")
	if err := useTokenFile(t, path); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(tokens.Set("1", "placeholder"), os.Chmod(path, 0o640)); err != nil {
		t.Fatal(err)
	}
	if _, err := tokens.Get("1"); err == nil {
		t.Error("the open file was read")
	}
	if tokens.Set("1", "placeholder-new") == nil {
		t.Error("the open file was written")
	}
}

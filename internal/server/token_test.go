package server

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestTheTokenFileKeepsTheToken(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no such permissions, so the file is refused there")
	}
	path := filepath.Join(t.TempDir(), "session-token")
	first, err := TokenFile(path)
	if err != nil || len(first) < 26 {
		t.Fatalf("no token: %v", err)
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("the file is not private: %v, %v", info, err)
	}
	if second, err := TokenFile(path); second != first || err != nil {
		t.Errorf("the token changed: %v", err)
	}
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if token, err := TokenFile(path); err == nil || token != "" {
		t.Error("a file that others can read was used")
	}
}

func TestAWrongTokenFileIsLeftAlone(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no such permissions, so the file is refused there")
	}
	for _, content := range []string{"", "placeholder", "ABC", strings.Repeat("A", 30) + " B"} {
		path := filepath.Join(t.TempDir(), "session-token")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		token, err := TokenFile(path)
		if err == nil || token != "" {
			t.Errorf("%q was accepted", content)
		} else if content != "" && strings.Contains(err.Error(), content) {
			t.Error("the error quotes the file")
		}
		if after, _ := os.ReadFile(path); string(after) != content {
			t.Errorf("%q was replaced", content)
		}
	}
}

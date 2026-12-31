package local

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kladostack/kladodraw/internal/atomicfile"
	"github.com/kladostack/kladodraw/internal/store"
)

const name = "Plan.kladodraw"

func open(t *testing.T) (*Store, string) {
	t.Helper()
	folder := t.TempDir()
	s, err := Open(folder)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s, folder
}

func create(t *testing.T, s *Store, name, content string) store.Revision {
	t.Helper()
	revision, err := s.Create(t.Context(), name, []byte(content))
	if err != nil {
		t.Fatal(err)
	}
	return revision
}

func wantFile(t *testing.T, path, content string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil || string(data) != content {
		t.Fatalf("file holds %q (%v), want %q", data, err, content)
	}
}

func wantOnly(t *testing.T, folder string, names ...string) {
	t.Helper()
	entries, err := os.ReadDir(folder)
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, entry := range entries {
		found = append(found, entry.Name())
	}
	if strings.Join(found, "|") != strings.Join(names, "|") {
		t.Fatalf("folder holds %q, want %q", found, names)
	}
}

func TestCreateWriteRead(t *testing.T) {
	s, folder := open(t)
	first := create(t, s, name, "one")
	second, err := s.Write(t.Context(), name, []byte("two"), first)
	if err != nil || second == first {
		t.Fatalf("Write = %q, %v", second, err)
	}
	data, revision, err := s.Read(t.Context(), name)
	if err != nil || string(data) != "two" || revision != second {
		t.Fatalf("Read = %q, %q, %v", data, revision, err)
	}
	wantOnly(t, folder, name)
}

func TestWriteKeepsAVersionItHasNotSeen(t *testing.T) {
	s, folder := open(t)
	base := create(t, s, name, "one")
	if err := os.WriteFile(filepath.Join(folder, name), []byte("from elsewhere"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Write(t.Context(), name, []byte("mine"), base); !errors.Is(err, store.ErrChanged) {
		t.Fatalf("Write = %v, want ErrChanged", err)
	}
	wantFile(t, filepath.Join(folder, name), "from elsewhere")
}

func TestWriteCanBeRepeated(t *testing.T) {
	s, _ := open(t)
	base := create(t, s, name, "one")
	for range 2 { // the first answer may have been lost
		if _, err := s.Write(t.Context(), name, []byte("two"), base); err != nil {
			t.Fatal(err)
		}
	}
}

func TestWriteDoesNotBringBackADeletedDrawing(t *testing.T) {
	s, folder := open(t)
	base := create(t, s, name, "one")
	if err := os.Remove(filepath.Join(folder, name)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Write(t.Context(), name, []byte("two"), base); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("Write = %v, want ErrNotFound", err)
	}
	wantOnly(t, folder)
}

func TestFailedWriteKeepsTheOldVersion(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder without write permission")
	}
	s, folder := open(t)
	base := create(t, s, name, "one")
	if err := os.Chmod(folder, 0o500); err != nil {
		t.Fatal(err)
	}
	_, writeErr := s.Write(t.Context(), name, []byte("two"), base)
	_, createErr := s.Create(t.Context(), "New.kladodraw", []byte("two"))
	if err := os.Chmod(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if writeErr == nil || createErr == nil {
		t.Fatalf("Write = %v, Create = %v, want errors", writeErr, createErr)
	}
	wantFile(t, filepath.Join(folder, name), "one")
	wantOnly(t, folder, name)
}

func TestInterruptedWriteIsNotListed(t *testing.T) {
	s, folder := open(t)
	create(t, s, name, "one")
	left := filepath.Join(folder, atomicfile.TempPrefix+"left"+store.Extension)
	if err := os.WriteFile(left, []byte(`{"type":`), 0o644); err != nil {
		t.Fatal(err)
	}
	list, err := s.List(t.Context())
	if err != nil || len(list) != 1 || list[0].Name != name {
		t.Fatalf("List = %v, %v", list, err)
	}
	wantFile(t, filepath.Join(folder, name), "one")
}

func TestCreateAndRenameNeverReplace(t *testing.T) {
	s, folder := open(t)
	create(t, s, name, "one")
	create(t, s, "Other.kladodraw", "two")
	if _, err := s.Create(t.Context(), name, []byte("new")); !errors.Is(err, store.ErrExists) {
		t.Fatalf("Create = %v, want ErrExists", err)
	}
	if err := s.Rename(t.Context(), "Other.kladodraw", name); !errors.Is(err, store.ErrExists) {
		t.Fatalf("Rename = %v, want ErrExists", err)
	}
	wantFile(t, filepath.Join(folder, name), "one")
	wantFile(t, filepath.Join(folder, "Other.kladodraw"), "two")
}

func TestRename(t *testing.T) {
	s, folder := open(t)
	create(t, s, name, "one")
	if err := s.Rename(t.Context(), name, "Größe 图.kladodraw"); err != nil {
		t.Fatal(err)
	}
	wantOnly(t, folder, "Größe 图.kladodraw")
	if err := s.Rename(t.Context(), name, "Again.kladodraw"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("Rename = %v, want ErrNotFound", err)
	}
	wantOnly(t, folder, "Größe 图.kladodraw")
}

func TestNamesStayInsideTheFolder(t *testing.T) {
	outside := t.TempDir()
	secret := filepath.Join(outside, "Secret.kladodraw")
	if err := os.WriteFile(secret, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	s, folder := open(t)
	names := []string{
		secret,
		"../" + filepath.Base(outside) + "/Secret.kladodraw",
		`..\Secret.kladodraw`,
		"sub/Secret.kladodraw",
		".kladodraw",
		"..kladodraw",
		"",
	}
	if runtime.GOOS != "windows" {
		if err := os.Symlink(secret, filepath.Join(folder, "Link.kladodraw")); err != nil {
			t.Fatal(err)
		}
		names = append(names, "Link.kladodraw")
	}
	for _, name := range names {
		if data, _, err := s.Read(t.Context(), name); err == nil {
			t.Errorf("Read(%q) = %q, want an error", name, data)
		}
		if _, err := s.Create(t.Context(), name, []byte("x")); err == nil {
			t.Errorf("Create(%q) worked", name)
		}
		if _, err := s.Write(t.Context(), name, []byte("x"), store.RevisionOf([]byte("secret"))); err == nil {
			t.Errorf("Write(%q) worked", name)
		}
	}
	wantFile(t, secret, "secret")
	if list, _ := s.List(t.Context()); len(list) != 0 {
		t.Errorf("List = %v, want nothing", list)
	}
}

func TestNewNamesWorkOnEverySystem(t *testing.T) {
	bad := []string{"a:b", "CON", "nul.old", "a?", "a.", " a", "a ", "a\n", strings.Repeat("a", 250)}
	for _, title := range bad {
		if store.ValidNewName(title + store.Extension) {
			t.Errorf("%q is accepted", title)
		}
	}
	for _, title := range []string{"a", "v1.2", "Console", "Größe 图"} {
		if !store.ValidNewName(title + store.Extension) {
			t.Errorf("%q is rejected", title)
		}
	}
	if store.ValidNewName("a.txt") {
		t.Error("another extension is accepted")
	}
}

func TestTwoCopiesNeverOverwriteEachOther(t *testing.T) {
	first, folder := open(t)
	second, err := Open(folder)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	create(t, first, name, "")

	const saves = 40
	var group sync.WaitGroup
	for _, s := range []*Store{first, second} {
		group.Go(func() {
			for done := 0; done < saves; {
				data, revision, err := s.Read(t.Context(), name)
				if err == nil {
					_, err = s.Write(t.Context(), name, append(data, 'x'), revision)
				}
				switch {
				case err == nil:
					done++
				case !errors.Is(err, store.ErrChanged):
					t.Error(err)
					return
				}
			}
		})
	}
	group.Wait()
	wantFile(t, filepath.Join(folder, name), strings.Repeat("x", 2*saves))
	wantOnly(t, folder, name) // the lock leaves no file behind
}

func TestDeleteOnlyRemovesTheVersionThatWasRead(t *testing.T) {
	s, folder := open(t)
	revision := create(t, s, name, "old")
	path := filepath.Join(folder, name)
	if err := os.WriteFile(path, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(t.Context(), name, revision); !errors.Is(err, store.ErrChanged) {
		t.Fatal(err)
	}
	wantFile(t, path, "new")
	_, revision, _ = s.Read(t.Context(), name)
	if err := s.Delete(t.Context(), name, revision); err != nil {
		t.Fatal(err)
	}
	wantOnly(t, folder)
}

func TestRevisionNoticesEveryChange(t *testing.T) {
	s, folder := open(t)
	first := create(t, s, name, "1")
	path := filepath.Join(folder, name)
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	for range 2 { // the second time it is known
		if revision, err := s.Revision(t.Context(), name); err != nil || revision != first {
			t.Fatal(revision, err)
		}
	}
	if err := os.WriteFile(path, []byte("2"), 0o600); err != nil {
		t.Fatal(err)
	}
	if revision, err := s.Revision(t.Context(), name); err != nil || revision == first {
		t.Fatal(revision, err)
	}
}

// Package local keeps drawings in a folder on this machine.
package local

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/kladostack/kladodraw/internal/atomicfile"
	"github.com/kladostack/kladodraw/internal/store"
)

const maxNameBytes = 200

// Store is a folder. Every access goes through os.Root, so a name can never
// lead outside of it.
type Store struct {
	root *os.Root
	mu   sync.Mutex // keeps the version check and the write together
}

var _ store.Store = (*Store)(nil)

func Open(folder string) (*Store, error) {
	root, err := os.OpenRoot(folder)
	if err != nil {
		return nil, err
	}
	return &Store{root: root}, nil
}

func (s *Store) Close() error { return s.root.Close() }

func (s *Store) List(context.Context) ([]store.Drawing, error) {
	folder, err := s.root.Open(".")
	if err != nil {
		return nil, err
	}
	defer folder.Close()
	entries, err := folder.ReadDir(-1)
	if err != nil {
		return nil, err
	}
	drawings := []store.Drawing{}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !isDrawing(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue // removed while listing
		}
		drawings = append(drawings, store.Drawing{Name: entry.Name(), Modified: info.ModTime()})
	}
	slices.SortFunc(drawings, func(a, b store.Drawing) int { return b.Modified.Compare(a.Modified) })
	return drawings, nil
}

func (s *Store) Read(_ context.Context, name string) ([]byte, store.Revision, error) {
	data, _, err := s.read(name)
	if err != nil {
		return nil, "", err
	}
	return data, revisionOf(data), nil
}

func (s *Store) Revision(ctx context.Context, name string) (store.Revision, error) {
	_, revision, err := s.Read(ctx, name)
	return revision, err
}

func (s *Store) Create(_ context.Context, name string, data []byte) (store.Revision, error) {
	if !validNewName(name) {
		return "", store.ErrInvalidName
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := atomicfile.Create(s.root, name, data, 0o644); err != nil {
		return "", translate(err)
	}
	return revisionOf(data), nil
}

func (s *Store) Write(_ context.Context, name string, data []byte, base store.Revision) (store.Revision, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, perm, err := s.read(name)
	if err != nil {
		return "", err
	}
	next := revisionOf(data)
	switch revisionOf(current) {
	case next: // a retry of a save that already worked
		return next, nil
	case base:
	default:
		return "", store.ErrChanged
	}
	if err := atomicfile.Replace(s.root, name, data, perm); err != nil {
		return "", translate(err)
	}
	return next, nil
}

func (s *Store) Rename(_ context.Context, from, to string) error {
	if !isDrawing(from) {
		return store.ErrNotFound
	}
	if !validNewName(to) {
		return store.ErrInvalidName
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return translate(atomicfile.Rename(s.root, from, to))
}

func (s *Store) read(name string) ([]byte, fs.FileMode, error) {
	if !isDrawing(name) {
		return nil, 0, store.ErrNotFound
	}
	// A link would be replaced by a plain file on the next save.
	info, err := s.root.Lstat(name)
	if err != nil {
		return nil, 0, translate(err)
	}
	if !info.Mode().IsRegular() {
		return nil, 0, store.ErrNotFound
	}
	file, err := s.root.Open(name)
	if err != nil {
		return nil, 0, translate(err)
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	return data, info.Mode().Perm(), err
}

func revisionOf(data []byte) store.Revision {
	sum := sha256.Sum256(data)
	return store.Revision(hex.EncodeToString(sum[:]))
}

func translate(err error) error {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return store.ErrNotFound
	case errors.Is(err, fs.ErrExist):
		return store.ErrExists
	}
	return err
}

// isDrawing accepts every name that a drawing in the folder can have.
func isDrawing(name string) bool {
	return strings.HasSuffix(name, store.Extension) &&
		!strings.HasPrefix(name, ".") &&
		!strings.ContainsAny(name, `/\`)
}

// validNewName accepts names that work on Linux, macOS, and Windows, because a
// folder may be synced between them.
func validNewName(name string) bool {
	title := strings.TrimSuffix(name, store.Extension)
	if !isDrawing(name) || len(name) > maxNameBytes || !utf8.ValidString(name) ||
		title != strings.TrimSpace(title) || strings.HasSuffix(title, ".") ||
		strings.ContainsAny(title, `<>:"|?*`) || strings.ContainsFunc(title, unicode.IsControl) {
		return false
	}
	device, _, _ := strings.Cut(strings.ToUpper(title), ".")
	return !reservedOnWindows[device]
}

var reservedOnWindows = map[string]bool{
	"CON": true, "PRN": true, "AUX": true, "NUL": true,
	"COM1": true, "COM2": true, "COM3": true, "COM4": true, "COM5": true,
	"COM6": true, "COM7": true, "COM8": true, "COM9": true,
	"LPT1": true, "LPT2": true, "LPT3": true, "LPT4": true, "LPT5": true,
	"LPT6": true, "LPT7": true, "LPT8": true, "LPT9": true,
}

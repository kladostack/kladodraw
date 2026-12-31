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
	"time"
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

	knownMu sync.Mutex
	known   knownRevision
}

// knownRevision saves reading a large file again when it did not change.
type knownRevision struct {
	name     string
	info     fs.FileInfo
	revision store.Revision
}

const (
	// settled is the age from which a change always shows in the file time. Some
	// file systems only store every second one.
	settled  = 3 * time.Second
	lockWait = 5 * time.Second
)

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
	info, err := s.stat(name)
	if err != nil {
		return "", err
	}
	s.knownMu.Lock()
	known := s.known
	s.knownMu.Unlock()
	if known.name == name && known.info.Size() == info.Size() &&
		known.info.ModTime().Equal(info.ModTime()) && os.SameFile(known.info, info) {
		return known.revision, nil
	}
	_, revision, err := s.Read(ctx, name)
	if err == nil && time.Since(info.ModTime()) > settled {
		s.knownMu.Lock()
		s.known = knownRevision{name, info, revision}
		s.knownMu.Unlock()
	}
	return revision, err
}

// lock keeps other running copies of the app out between the version check and
// the write. A folder that cannot be locked is used without it.
func (s *Store) lock() (release func(), err error) {
	s.mu.Lock()
	for start := time.Now(); ; time.Sleep(5 * time.Millisecond) {
		unlock, busy := tryLock(s.root)
		if !busy {
			return func() {
				if unlock != nil {
					unlock()
				}
				s.mu.Unlock()
			}, nil
		}
		if time.Since(start) > lockWait {
			s.mu.Unlock()
			return nil, errors.New("the folder is locked by another copy of the app")
		}
	}
}

func (s *Store) Create(_ context.Context, name string, data []byte) (store.Revision, error) {
	if !validNewName(name) {
		return "", store.ErrInvalidName
	}
	release, err := s.lock()
	if err != nil {
		return "", err
	}
	defer release()
	if err := atomicfile.Create(s.root, name, data, 0o644); err != nil {
		return "", translate(err)
	}
	return revisionOf(data), nil
}

func (s *Store) Write(_ context.Context, name string, data []byte, base store.Revision) (store.Revision, error) {
	release, err := s.lock()
	if err != nil {
		return "", err
	}
	defer release()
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
	release, err := s.lock()
	if err != nil {
		return err
	}
	defer release()
	return translate(atomicfile.Rename(s.root, from, to))
}

func (s *Store) Delete(_ context.Context, name string, base store.Revision) error {
	release, err := s.lock()
	if err != nil {
		return err
	}
	defer release()
	current, _, err := s.read(name)
	if err != nil {
		return err
	}
	if revisionOf(current) != base {
		return store.ErrChanged
	}
	return translate(s.root.Remove(name))
}

// stat describes a drawing. A link is not one, because the next save would
// replace it by a plain file.
func (s *Store) stat(name string) (fs.FileInfo, error) {
	if !isDrawing(name) {
		return nil, store.ErrNotFound
	}
	info, err := s.root.Lstat(name)
	if err != nil {
		return nil, translate(err)
	}
	if !info.Mode().IsRegular() {
		return nil, store.ErrNotFound
	}
	return info, nil
}

func (s *Store) read(name string) ([]byte, fs.FileMode, error) {
	info, err := s.stat(name)
	if err != nil {
		return nil, 0, err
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

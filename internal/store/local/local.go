// Package local keeps drawings in a folder on this machine.
package local

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/kladostack/kladodraw/internal/atomicfile"
	"github.com/kladostack/kladodraw/internal/folderlock"
	"github.com/kladostack/kladodraw/internal/store"
)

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
		if !entry.Type().IsRegular() || !store.IsDrawing(entry.Name()) {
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
	return data, store.RevisionOf(data), nil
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

// Newer has no base, because every version in the folder was read by the caller
// or made elsewhere.
func (s *Store) Newer(ctx context.Context, name string, _ store.Revision) (store.Newer, error) {
	data, revision, err := s.Read(ctx, name)
	return store.Newer{Content: data, Revision: revision}, err
}

// Status is always the same, because a save goes straight into the folder.
func (s *Store) Status(string) store.Status { return store.Status{} }

func (s *Store) Key(name string) (place, id string) { return s.root.Name(), name }

// lock keeps other running copies of the app out between the version check and
// the write. A folder that cannot be locked is used without it.
func (s *Store) lock() (release func(), err error) {
	s.mu.Lock()
	for start := time.Now(); ; time.Sleep(5 * time.Millisecond) {
		unlock, busy := folderlock.TryLock(s.root)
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
	if !store.ValidNewName(name) {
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
	return store.RevisionOf(data), nil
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
	next := store.RevisionOf(data)
	switch store.RevisionOf(current) {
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
	if !store.IsDrawing(from) {
		return store.ErrNotFound
	}
	if !store.ValidNewName(to) {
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
	if store.RevisionOf(current) != base {
		return store.ErrChanged
	}
	return translate(s.root.Remove(name))
}

// stat describes a drawing. A link is not one, because the next save would
// replace it by a plain file.
func (s *Store) stat(name string) (fs.FileInfo, error) {
	if !store.IsDrawing(name) {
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

func translate(err error) error {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return store.ErrNotFound
	case errors.Is(err, fs.ErrExist):
		return store.ErrExists
	}
	return err
}

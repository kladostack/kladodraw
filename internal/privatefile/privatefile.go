// Package privatefile keeps a secret in a file that only its owner can read. The
// file is not encrypted, so it is for a container that has no keychain.
package privatefile

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

// ErrNotPrivate refuses a file that someone else may be able to read.
var ErrNotPrivate = errors.New("other users of this computer may be able to read it")

type File struct {
	folder *os.Root
	name   string
}

// Open checks that a file here is private, and creates nothing.
func Open(path string) (*File, error) {
	folder, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	f := &File{folder: folder, name: filepath.Base(path)}
	if _, err = f.Read(); err == nil {
		err = f.probe()
	}
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	return f, nil
}

func (f *File) Close() error { return f.folder.Close() }

// probe finds out whether a file here can be private. Some mounted folders and
// Windows ignore the permissions, and a secret must never get there.
func (f *File) probe() error {
	name := atomicfile.TempPrefix + "probe"
	_ = f.folder.Remove(name)
	file, err := f.folder.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	info, err := file.Stat()
	err = errors.Join(err, file.Close(), f.folder.Remove(name))
	if err == nil && !private(info) {
		err = ErrNotPrivate
	}
	return err
}

func private(info fs.FileInfo) bool {
	return info.Mode().IsRegular() && info.Mode().Perm()&0o077 == 0
}

// Read returns nil when there is no file yet.
func (f *File) Read() ([]byte, error) {
	info, err := f.folder.Lstat(f.name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !private(info) {
		return nil, ErrNotPrivate
	}
	return f.folder.ReadFile(f.name)
}

func (f *File) Write(data []byte) error {
	return atomicfile.Replace(f.folder, f.name, data, 0o600)
}

// Remove is fine with a file that is gone already.
func (f *File) Remove() error {
	if err := f.folder.Remove(f.name); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

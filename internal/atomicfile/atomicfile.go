// Package atomicfile replaces files so that a crash leaves either the old or the
// new content, never a part of one.
package atomicfile

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
)

// TempPrefix starts the name of every temporary file.
const TempPrefix = ".kladodraw-tmp-"

// Replace writes data to a temporary file in the folder and renames it to name.
func Replace(root *os.Root, name string, data []byte, perm fs.FileMode) (err error) {
	temp := TempPrefix + rand.Text()
	file, err := root.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = root.Remove(temp)
		}
	}()
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = root.Rename(temp, name); err != nil {
		return err
	}
	syncFolder(root)
	return nil
}

// Create is Replace for a name that must not exist yet. It returns an error that
// matches fs.ErrExist when it does.
func Create(root *os.Root, name string, data []byte, perm fs.FileMode) error {
	return reserve(root, name, func() error { return Replace(root, name, data, perm) })
}

// Rename moves a file to a name that must not exist yet.
func Rename(root *os.Root, from, to string) error {
	before, err := root.Lstat(from)
	if err != nil {
		return err
	}
	// Only the case of a letter changed on a system that ignores case.
	if after, err := root.Lstat(to); err == nil && os.SameFile(before, after) {
		return root.Rename(from, to)
	}
	return reserve(root, to, func() error { return root.Rename(from, to) })
}

// reserve claims a name with an empty file, because a plain rename would replace
// a file that another program created in the meantime.
func reserve(root *os.Root, name string, fill func() error) error {
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if err := errors.Join(file.Close(), fill()); err != nil {
		if info, statErr := root.Lstat(name); statErr == nil && info.Size() == 0 {
			_ = root.Remove(name)
		}
		return err
	}
	syncFolder(root)
	return nil
}

// syncFolder makes a rename survive a power cut. Not every system supports it.
func syncFolder(root *os.Root) {
	if folder, err := root.Open("."); err == nil {
		_ = folder.Sync()
		_ = folder.Close()
	}
}

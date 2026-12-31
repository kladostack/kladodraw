//go:build !windows

// Package folderlock keeps two running copies of the app from writing to one folder
// at the same time.
package folderlock

import (
	"errors"
	"os"
	"syscall"
)

// TryLock locks the folder itself, so no extra file appears in it. The system
// releases the lock when the program ends.
func TryLock(root *os.Root) (release func(), busy bool) {
	folder, err := root.Open(".")
	if err != nil {
		return nil, false
	}
	err = syscall.Flock(int(folder.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
	if err == nil {
		return func() { _ = folder.Close() }, false
	}
	_ = folder.Close()
	return nil, errors.Is(err, syscall.EWOULDBLOCK) || errors.Is(err, syscall.EINTR)
}

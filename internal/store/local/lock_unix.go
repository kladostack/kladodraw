//go:build !windows

package local

import (
	"errors"
	"os"
	"syscall"
)

// tryLock locks the folder itself, so no extra file appears in it. The system
// releases the lock when the program ends.
func tryLock(root *os.Root) (release func(), busy bool) {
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

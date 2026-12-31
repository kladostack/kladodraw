package folderlock

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

const errorSharingViolation = syscall.Errno(32)

// TryLock opens a file that nobody else may open meanwhile. It is kept outside
// the folder, so it is not synced. The system closes it when the program ends.
func TryLock(root *os.Root) (release func(), busy bool) {
	sum := sha256.Sum256([]byte(strings.ToLower(root.Name())))
	name := filepath.Join(os.TempDir(), "kladodraw-"+hex.EncodeToString(sum[:8])+".lock")
	path, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, false
	}
	handle, err := syscall.CreateFile(path, syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, errors.Is(err, errorSharingViolation)
	}
	return func() { _ = syscall.CloseHandle(handle) }, false
}

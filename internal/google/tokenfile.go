package google

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

var (
	errNotPrivate = errors.New("other users of this computer may be able to read it")
	errUnreadable = errors.New("it is not a sign-in file of Kladodraw")
)

// UseTokenFile keeps the sign-in in a file instead of the keychain, for a
// container that has none. The file is not encrypted, so only its owner may have
// access. When that is not possible, the sign-in lasts until the app stops.
func UseTokenFile(path string) error {
	file, err := openTokenFile(path)
	if err != nil {
		tokens = noKeychain{}
		return err
	}
	tokens = file
	return nil
}

// tokenFile holds the refresh token of each account.
type tokenFile struct {
	folder *os.Root
	name   string
	mu     sync.Mutex
}

func openTokenFile(path string) (*tokenFile, error) {
	folder, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	f := &tokenFile{folder: folder, name: filepath.Base(path)}
	if _, err = f.read(); err == nil {
		err = f.probe()
	}
	if err != nil {
		_ = folder.Close()
		return nil, err
	}
	return f, nil
}

// probe finds out whether a file here can be private. Some mounted folders and
// Windows ignore the permissions, and an open sign-in must never get there.
func (f *tokenFile) probe() error {
	name := atomicfile.TempPrefix + "probe"
	_ = f.folder.Remove(name)
	file, err := f.folder.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	info, err := file.Stat()
	err = errors.Join(err, file.Close(), f.folder.Remove(name))
	if err == nil && !private(info) {
		err = errNotPrivate
	}
	return err
}

func private(info fs.FileInfo) bool {
	return info.Mode().IsRegular() && info.Mode().Perm()&0o077 == 0
}

func (f *tokenFile) read() (map[string]string, error) {
	saved := map[string]string{}
	info, err := f.folder.Lstat(f.name)
	if errors.Is(err, fs.ErrNotExist) {
		return saved, nil
	}
	if err != nil {
		return nil, err
	}
	if !private(info) {
		return nil, errNotPrivate
	}
	data, err := f.folder.ReadFile(f.name)
	if err != nil {
		return nil, err
	}
	// The error of the parser could quote the content.
	if json.Unmarshal(data, &saved) != nil || saved == nil {
		return nil, errUnreadable
	}
	return saved, nil
}

func (f *tokenFile) change(edit func(map[string]string)) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	saved, err := f.read()
	if err != nil {
		return err
	}
	edit(saved)
	if len(saved) == 0 {
		if err := f.folder.Remove(f.name); !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return nil
	}
	data, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	return atomicfile.Replace(f.folder, f.name, data, 0o600)
}

func (f *tokenFile) Get(account string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	saved, err := f.read()
	if err != nil {
		return "", err
	}
	token, ok := saved[keychainUser(account)]
	if !ok {
		return "", errNoToken
	}
	return token, nil
}

func (f *tokenFile) Set(account, token string) error {
	return f.change(func(saved map[string]string) { saved[keychainUser(account)] = token })
}

func (f *tokenFile) Delete(account string) error {
	return f.change(func(saved map[string]string) { delete(saved, keychainUser(account)) })
}

// noKeychain remembers nothing.
type noKeychain struct{}

func (noKeychain) Get(string) (string, error) { return "", errNoToken }
func (noKeychain) Set(string, string) error   { return errors.New("no keychain") }
func (noKeychain) Delete(string) error        { return nil }

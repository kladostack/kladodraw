package google

import (
	"encoding/json"
	"errors"
	"sync"

	"github.com/kladostack/kladodraw/internal/privatefile"
)

var errUnreadable = errors.New("it is not a sign-in file of Kladodraw")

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
	file *privatefile.File
	mu   sync.Mutex
}

func openTokenFile(path string) (*tokenFile, error) {
	file, err := privatefile.Open(path)
	if err != nil {
		return nil, err
	}
	f := &tokenFile{file: file}
	if _, err := f.read(); err != nil {
		_ = file.Close()
		return nil, err
	}
	return f, nil
}

func (f *tokenFile) read() (map[string]string, error) {
	saved := map[string]string{}
	data, err := f.file.Read()
	if data == nil || err != nil {
		return saved, err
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
		return f.file.Remove()
	}
	data, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	return f.file.Write(data)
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

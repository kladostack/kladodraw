//go:build fakegoogle

package google

import (
	"errors"
	"os"
	"path/filepath"

	"github.com/zalando/go-keyring"
)

// The end-to-end tests run the real binary with this file built in. It is never
// part of a release.
func init() {
	if address := os.Getenv("KLADODRAW_TEST_GOOGLE"); address != "" {
		UseServer(address)
	}
	tokens = testKeychain{os.Getenv("KLADODRAW_TEST_KEYCHAIN")}
}

type testKeychain struct{ folder string }

func (k testKeychain) Get(account string) (string, error) {
	data, err := os.ReadFile(filepath.Join(k.folder, account))
	if errors.Is(err, os.ErrNotExist) {
		err = keyring.ErrNotFound
	}
	return string(data), err
}

func (k testKeychain) Set(account, token string) error {
	if k.folder == "" {
		return errors.New("no keychain")
	}
	return os.WriteFile(filepath.Join(k.folder, account), []byte(token), 0o600)
}

func (k testKeychain) Delete(account string) error {
	return os.Remove(filepath.Join(k.folder, account))
}

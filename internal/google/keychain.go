package google

import "github.com/zalando/go-keyring"

// keychain keeps the refresh token of an account. Tests replace it.
type keychain interface {
	Get(account string) (string, error)
	Set(account, token string) error
	Delete(account string) error
}

const keychainService = "kladodraw"

type systemKeychain struct{}

func (systemKeychain) Get(account string) (string, error) {
	return keyring.Get(keychainService, keychainUser(account))
}

func (systemKeychain) Set(account, token string) error {
	return keyring.Set(keychainService, keychainUser(account), token)
}

func (systemKeychain) Delete(account string) error {
	return keyring.Delete(keychainService, keychainUser(account))
}

func keychainUser(account string) string { return "google-drive-" + account }

var tokens keychain = systemKeychain{}

var errNoToken = keyring.ErrNotFound

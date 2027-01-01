package server

import (
	"crypto/rand"
	"errors"
	"regexp"
	"strings"

	"github.com/kladostack/kladodraw/internal/privatefile"
)

var savedToken = regexp.MustCompile(`^[A-Z2-7]{26,}$`)

var errNoSessionToken = errors.New("it is not a token file of Kladodraw")

// NewToken makes the secret of a run. The start link is the only place to show it.
func NewToken() string { return rand.Text() }

// TokenFile returns the token in this file, and creates the file at the first
// start. It lets a container keep its link. A file that is not private or not
// ours is refused and left as it is.
func TokenFile(path string) (string, error) {
	file, err := privatefile.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	data, err := file.Read()
	if err != nil {
		return "", err
	}
	if data == nil {
		token := NewToken()
		return token, file.Write([]byte(token + "\n"))
	}
	token := strings.TrimSpace(string(data))
	if !savedToken.MatchString(token) {
		return "", errNoSessionToken
	}
	return token, nil
}

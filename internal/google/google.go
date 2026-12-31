// Package google signs in to a Google account and calls Google Drive. Its errors
// never hold a token, a file name, or a file ID.
package google

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"time"
)

// Scope gives access only to files that the user opens or creates with the app.
const Scope = "https://www.googleapis.com/auth/drive.file"

// Both are set when the app is built. A build without them has no Google Drive.
var (
	clientID     string
	clientSecret string
)

// endpoints are the addresses of Google. Tests replace them with a fake.
type endpoints struct {
	auth, token, drive, upload string
}

var google = endpoints{
	auth:   "https://accounts.google.com/o/oauth2/v2/auth",
	token:  "https://oauth2.googleapis.com/token",
	drive:  "https://www.googleapis.com/drive/v3",
	upload: "https://www.googleapis.com/upload/drive/v3",
}

// Available tells whether this build can connect to Google Drive.
func Available() bool { return clientID != "" }

var (
	// ErrOffline means that Google did not answer.
	ErrOffline = errors.New("Google cannot be reached")
	// ErrSignIn means that the user has to sign in, for the first time or again.
	ErrSignIn = errors.New("the Google sign-in is missing or no longer valid")
	// ErrScope means that the user signed in without allowing access to files.
	ErrScope = errors.New("the access to Google Drive was not allowed")
)

// APIError is an answer of Google that reports a problem.
type APIError struct {
	Status int
	Reason string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("Google answered with status %d, %s", e.Status, e.Reason)
}

// NotFound tells whether a file is gone, or not shared with the user any more.
func NotFound(err error) bool {
	var api *APIError
	return errors.As(err, &api) && api.Status == http.StatusNotFound
}

var client = &http.Client{
	Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
		IdleConnTimeout:       90 * time.Second,
		ForceAttemptHTTP2:     true,
	},
}

// UseServer replaces Google by a fake. Only tests call it.
func UseServer(address string) {
	clientID, clientSecret = "test-client", "test-secret"
	google = endpoints{address + "/auth", address + "/token", address + "/drive/v3", address + "/upload/drive/v3"}
}

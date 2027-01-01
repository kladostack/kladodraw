package server

import "crypto/rand"

// NewToken makes the secret of a run. The start link is the only place to show it.
func NewToken() string { return rand.Text() }

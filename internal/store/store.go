// Package store defines where drawings are kept.
package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Extension ends the name of every drawing.
const Extension = ".kladodraw"

var (
	ErrNotFound    = errors.New("the drawing does not exist")
	ErrExists      = errors.New("a drawing with this name already exists")
	ErrChanged     = errors.New("the drawing was changed by someone else")
	ErrInvalidName = errors.New("this name cannot be used for a drawing")
	ErrReadOnly    = errors.New("the drawing may only be viewed")
	ErrOffline     = errors.New("the storage cannot be reached")
	ErrSignIn      = errors.New("the storage needs a new sign-in")
)

// Revision identifies one saved version of a drawing.
type Revision string

type Drawing struct {
	Name     string    `json:"name"`
	Modified time.Time `json:"modified"`
	// Waiting drawings have changes that are only on this computer so far.
	Waiting bool `json:"waiting,omitempty"`
}

// Newer is a version that replaced an older one.
type Newer struct {
	Content  []byte
	Revision Revision
	// Base is the last version that both sides had in common. It is nil when that
	// is the version the caller knows.
	Base []byte
}

// State tells how far the changes of a drawing got.
type State string

const (
	Stored   State = ""          // nothing is left to do
	Waiting  State = "waiting"   // on this computer, and on its way
	Offline  State = "offline"   // on this computer, until there is a connection
	SignIn   State = "sign-in"   // on this computer, until the user signs in
	Full     State = "full"      // on this computer, because the storage is full
	NoAccess State = "no-access" // on this computer, because changing it is not allowed
	Failed   State = "failed"    // on this computer, for another reason
)

type Status struct {
	State    State
	ReadOnly bool
}

// Store keeps drawings by name. A name includes the extension.
type Store interface {
	List(ctx context.Context) ([]Drawing, error)
	Read(ctx context.Context, name string) ([]byte, Revision, error)
	Revision(ctx context.Context, name string) (Revision, error)
	// Newer returns what replaced the version known.
	Newer(ctx context.Context, name string, known Revision) (Newer, error)
	Status(name string) Status
	// Key names a drawing for its backups. The place is the same for all drawings
	// of a store.
	Key(name string) (place, id string)
	// Create saves a new drawing, or returns ErrExists.
	Create(ctx context.Context, name string, data []byte) (Revision, error)
	// Write replaces the version base. It returns ErrChanged when the stored
	// drawing is no longer that version.
	Write(ctx context.Context, name string, data []byte, base Revision) (Revision, error)
	Rename(ctx context.Context, from, to string) error
	// Delete removes the version base, or returns ErrChanged.
	Delete(ctx context.Context, name string, base Revision) error
}

// RevisionOf names a version by its content, so the same content is the same
// version everywhere.
func RevisionOf(data []byte) Revision {
	sum := sha256.Sum256(data)
	return Revision(hex.EncodeToString(sum[:]))
}

const maxNameBytes = 200

// IsDrawing accepts every name that a stored drawing can have.
func IsDrawing(name string) bool {
	return strings.HasSuffix(name, Extension) &&
		!strings.HasPrefix(name, ".") &&
		!strings.ContainsAny(name, `/\`)
}

// ValidNewName accepts names that work on Linux, macOS, and Windows, because a
// folder may be synced between them.
func ValidNewName(name string) bool {
	title := strings.TrimSuffix(name, Extension)
	if !IsDrawing(name) || len(name) > maxNameBytes || !utf8.ValidString(name) ||
		title != strings.TrimSpace(title) || strings.HasSuffix(title, ".") ||
		strings.ContainsAny(title, `<>:"|?*`) || strings.ContainsFunc(title, unicode.IsControl) {
		return false
	}
	device, _, _ := strings.Cut(strings.ToUpper(title), ".")
	return !reservedOnWindows[device]
}

var reservedOnWindows = map[string]bool{
	"CON": true, "PRN": true, "AUX": true, "NUL": true,
	"COM1": true, "COM2": true, "COM3": true, "COM4": true, "COM5": true,
	"COM6": true, "COM7": true, "COM8": true, "COM9": true,
	"LPT1": true, "LPT2": true, "LPT3": true, "LPT4": true, "LPT5": true,
	"LPT6": true, "LPT7": true, "LPT8": true, "LPT9": true,
}

// Package store defines where drawings are kept.
package store

import (
	"context"
	"errors"
	"time"
)

// Extension ends the name of every drawing.
const Extension = ".kladodraw"

var (
	ErrNotFound    = errors.New("the drawing does not exist")
	ErrExists      = errors.New("a drawing with this name already exists")
	ErrChanged     = errors.New("the drawing was changed by someone else")
	ErrInvalidName = errors.New("this name cannot be used for a drawing")
)

// Revision identifies one saved version of a drawing.
type Revision string

type Drawing struct {
	Name     string    `json:"name"`
	Modified time.Time `json:"modified"`
}

// Store keeps drawings by name. A name includes the extension.
type Store interface {
	List(ctx context.Context) ([]Drawing, error)
	Read(ctx context.Context, name string) ([]byte, Revision, error)
	Revision(ctx context.Context, name string) (Revision, error)
	// Create saves a new drawing, or returns ErrExists.
	Create(ctx context.Context, name string, data []byte) (Revision, error)
	// Write replaces the version base. It returns ErrChanged when the stored
	// drawing is no longer that version.
	Write(ctx context.Context, name string, data []byte, base Revision) (Revision, error)
	Rename(ctx context.Context, from, to string) error
	// Delete removes the version base, or returns ErrChanged.
	Delete(ctx context.Context, name string, base Revision) error
}

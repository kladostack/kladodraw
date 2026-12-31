// Package config keeps the settings and the shape library of this user.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"sync"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

const (
	settingsFile = "config.json"
	libraryFile  = "library.json"
)

type Settings struct {
	Folder      string `json:"folder"`
	LastDrawing string `json:"lastDrawing"`
	Theme       string `json:"theme"`
}

// Dir is the folder that holds the settings.
type Dir struct {
	root *os.Root

	mu       sync.Mutex
	settings Settings
	// raw also holds keys written by a newer version, so that they are kept.
	raw map[string]json.RawMessage
}

// Open reads the settings and creates the folder when it is missing. A settings
// file that cannot be read is an error, and stays as it is.
func Open(path string) (*Dir, error) {
	if err := os.MkdirAll(path, 0o700); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, err
	}
	dir := &Dir{root: root, raw: map[string]json.RawMessage{}}
	data, err := root.ReadFile(settingsFile)
	if errors.Is(err, fs.ErrNotExist) {
		return dir, nil
	}
	if err == nil {
		err = errors.Join(json.Unmarshal(data, &dir.raw), json.Unmarshal(data, &dir.settings))
	}
	if err != nil {
		_ = root.Close()
		return nil, fmt.Errorf("cannot read %s in %s: %w", settingsFile, path, err)
	}
	return dir, nil
}

func (d *Dir) Close() error { return d.root.Close() }

func (d *Dir) Settings() Settings {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.settings
}

// Update changes the settings and saves them.
func (d *Dir) Update(change func(*Settings)) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	next := d.settings
	change(&next)
	if next == d.settings {
		return nil
	}
	known, err := json.Marshal(next)
	if err != nil {
		return err
	}
	raw := maps.Clone(d.raw)
	if raw == nil {
		raw = map[string]json.RawMessage{}
	}
	if err := json.Unmarshal(known, &raw); err != nil {
		return err
	}
	data, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return err
	}
	if err := atomicfile.Replace(d.root, settingsFile, append(data, '\n'), 0o600); err != nil {
		return err
	}
	d.settings, d.raw = next, raw
	return nil
}

// Library returns the saved shape library, or nil when there is none.
func (d *Dir) Library() ([]byte, error) {
	data, err := d.root.ReadFile(libraryFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return data, err
}

func (d *Dir) SaveLibrary(data []byte) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	return atomicfile.Replace(d.root, libraryFile, data, 0o600)
}

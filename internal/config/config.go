// Package config keeps the settings, the shape library, and the icon sets of this user.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path"
	"regexp"
	"strings"
	"sync"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

const (
	settingsFile = "config.json"
	libraryFile  = "library.json"
	iconsFolder  = "icons"
)

type Settings struct {
	Folder      string `json:"folder"`
	LastDrawing string `json:"lastDrawing"`
	Theme       string `json:"theme"`
	// Storage says where the drawings are, StorageDrive or the folder.
	Storage string `json:"storage,omitempty"`
}

const (
	StorageFolder = "folder"
	StorageDrive  = "drive"
)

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

const (
	driveFolder = "drive"
	accountFile = driveFolder + "/account.json"
)

var accountID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// Account returns the Google account that is connected, or nil.
func (d *Dir) Account() ([]byte, error) {
	data, err := d.root.ReadFile(accountFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return data, err
}

// SaveAccount remembers the connected account. It holds no sign-in.
func (d *Dir) SaveAccount(data []byte) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if err := d.root.MkdirAll(driveFolder, 0o700); err != nil {
		return err
	}
	return atomicfile.Replace(d.root, accountFile, data, 0o600)
}

func (d *Dir) RemoveAccount() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.root.Remove(accountFile)
}

// OpenCopies opens the folder for the offline copies of an account.
func (d *Dir) OpenCopies(account string) (*os.Root, error) {
	if !accountID.MatchString(account) {
		return nil, errors.New("invalid account")
	}
	folder := path.Join(driveFolder, account)
	if err := d.root.MkdirAll(folder, 0o700); err != nil {
		return nil, err
	}
	return d.root.OpenRoot(folder)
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

// ErrIconSet reports an id that cannot name an icon set.
var ErrIconSet = errors.New("invalid icon set")

var iconSetID = regexp.MustCompile(`^[a-z0-9-]{1,64}$`)

func iconSetFile(id string) (string, error) {
	if !iconSetID.MatchString(id) {
		return "", ErrIconSet
	}
	return path.Join(iconsFolder, id+".json"), nil
}

// IconSets names the icon sets that the user loaded.
func (d *Dir) IconSets() ([]string, error) {
	ids := []string{}
	entries, err := fs.ReadDir(d.root.FS(), iconsFolder)
	if errors.Is(err, fs.ErrNotExist) {
		return ids, nil
	}
	for _, entry := range entries {
		id, isJSON := strings.CutSuffix(entry.Name(), ".json")
		if isJSON && iconSetID.MatchString(id) {
			ids = append(ids, id)
		}
	}
	return ids, err
}

func (d *Dir) IconSet(id string) ([]byte, error) {
	file, err := iconSetFile(id)
	if err != nil {
		return nil, err
	}
	return d.root.ReadFile(file)
}

func (d *Dir) SaveIconSet(id string, data []byte) error {
	file, err := iconSetFile(id)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if err := d.root.MkdirAll(iconsFolder, 0o700); err != nil {
		return err
	}
	return atomicfile.Replace(d.root, file, data, 0o600)
}

func (d *Dir) DeleteIconSet(id string) error {
	file, err := iconSetFile(id)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.root.Remove(file)
}

package drive

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"time"

	"github.com/kladostack/kladodraw/internal/atomicfile"
	"github.com/kladostack/kladodraw/internal/store"
)

const (
	indexFile     = "index.json"
	contentFolder = "content"
)

// entry is one drawing. Versions are named by the hash of their content.
type entry struct {
	ID string `json:"id"`
	// Name is unique here. Title is the name in Google Drive, where several files
	// can have the same one.
	Name     string    `json:"name"`
	Title    string    `json:"title"`
	Modified time.Time `json:"modified"`
	Owned    bool      `json:"owned"`
	CanEdit  bool      `json:"canEdit"`

	IsNew   bool `json:"isNew,omitempty"`   // not in Google Drive yet
	Renamed bool `json:"renamed,omitempty"` // here, and not there yet
	Gone    bool `json:"gone,omitempty"`    // deleted there, or not shared any more

	Local   string `json:"local,omitempty"`   // what the user sees
	Remote  string `json:"remote,omitempty"`  // what Google Drive had last
	Base    string `json:"base,omitempty"`    // what both had in common
	Outside string `json:"outside,omitempty"` // to be merged into Local by the page

	Upload *upload `json:"upload,omitempty"`
}

// upload is kept from before an upload until it was checked, so a crash or a lost
// answer in between is noticed.
type upload struct {
	Hash   string `json:"hash"`
	Base   string `json:"base,omitempty"`
	Before string `json:"before,omitempty"` // the revision that it should replace
}

// revision names the state that a save replaces. While a version waits to be
// merged, it covers both sides, so a page that saw only one of them cannot save.
func (e *entry) revision() store.Revision {
	if e.Outside != "" {
		return store.Revision(e.Outside + "." + e.Local)
	}
	return store.Revision(e.Local)
}

func (e *entry) pending() bool {
	return e.IsNew || e.Renamed || e.Outside != "" || e.Local != "" && e.Local != e.Remote
}

// files is the folder on this computer.
type files struct {
	root *os.Root

	Folder  string            `json:"folder,omitempty"` // the ID of our folder in Google Drive
	IDs     []string          `json:"ids,omitempty"`
	Entries map[string]*entry `json:"entries"`
}

func openFiles(root *os.Root) (files, error) {
	f := files{root: root, Entries: map[string]*entry{}}
	if err := root.MkdirAll(contentFolder, 0o700); err != nil {
		return f, err
	}
	data, err := root.ReadFile(indexFile)
	if errors.Is(err, fs.ErrNotExist) {
		return f, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &f)
	}
	if err != nil {
		// It may be the only trace of changes, so it is not replaced.
		return f, fmt.Errorf("cannot read %s in %s: %w", indexFile, root.Name(), err)
	}
	if f.Entries == nil {
		f.Entries = map[string]*entry{}
	}
	f.clean()
	return f, nil
}

// save writes the index, and then removes versions that nothing names any more.
func (f *files) save() error {
	data, err := json.Marshal(f)
	if err != nil {
		return err
	}
	if err := atomicfile.Replace(f.root, indexFile, data, 0o600); err != nil {
		return err
	}
	f.clean()
	return nil
}

func contentFile(hash string) string { return contentFolder + "/" + hash + store.Extension }

// put stores a version. It is kept only when an entry names it at the next save.
func (f *files) put(data []byte) (string, error) {
	hash := string(store.RevisionOf(data))
	if info, err := f.root.Stat(contentFile(hash)); err == nil && info.Size() == int64(len(data)) {
		return hash, nil
	}
	return hash, atomicfile.Replace(f.root, contentFile(hash), data, 0o600)
}

func (f *files) content(hash string) ([]byte, error) {
	data, err := f.root.ReadFile(contentFile(hash))
	if err == nil && string(store.RevisionOf(data)) != hash {
		return nil, errors.New("a copy on this computer is damaged")
	}
	return data, err
}

func (f *files) clean() {
	used := map[string]bool{}
	for _, e := range f.Entries {
		for _, hash := range []string{e.Local, e.Remote, e.Base, e.Outside} {
			used[hash] = true
		}
		if e.Upload != nil {
			used[e.Upload.Hash], used[e.Upload.Base] = true, true
		}
	}
	kept, err := fs.ReadDir(f.root.FS(), contentFolder)
	if err != nil {
		return
	}
	for _, file := range kept {
		if hash, ok := strings.CutSuffix(file.Name(), store.Extension); ok && !used[hash] {
			_ = f.root.Remove(contentFolder + "/" + file.Name())
		}
	}
}

package server

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/kladostack/kladodraw/internal/platform"
)

type folderList struct {
	Path    string   `json:"path"`
	Parent  string   `json:"parent"`
	Folders []string `json:"folders"`
}

// listFolders names the folders inside a folder, so that the user can pick one.
// A browser does not tell a page where a folder is. Files are never listed.
func (s *Server) listFolders(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	if path == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			home = platform.Drives()[0]
		}
		path = home
	}
	if !filepath.IsAbs(path) {
		fail(w, http.StatusBadRequest, "path", "Enter the full path of a folder.")
		return
	}
	path = filepath.Clean(path)
	entries, err := os.ReadDir(path)
	if err != nil {
		failFolder(w, err)
		return
	}
	result := folderList{Path: path, Folders: []string{}}
	if parent := filepath.Dir(path); parent != path {
		result.Parent = parent
	} else {
		for _, drive := range platform.Drives() {
			if drive != path {
				result.Folders = append(result.Folders, drive)
			}
		}
	}
	for _, entry := range entries {
		full := filepath.Join(path, entry.Name())
		if !strings.HasPrefix(entry.Name(), ".") && isFolder(entry, full) {
			result.Folders = append(result.Folders, full)
		}
	}
	slices.SortFunc(result.Folders, func(a, b string) int {
		return strings.Compare(strings.ToLower(a), strings.ToLower(b))
	})
	reply(w, http.StatusOK, result)
}

func isFolder(entry fs.DirEntry, path string) bool {
	if entry.Type()&fs.ModeSymlink == 0 {
		return entry.IsDir()
	}
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func makeFolder(path string) error {
	err := os.Mkdir(path, 0o755)
	if errors.Is(err, fs.ErrExist) {
		return nil // opening it reports when it is not a folder
	}
	return err
}

func failFolder(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		fail(w, http.StatusNotFound, "no-such-folder", "This folder does not exist.")
	case errors.Is(err, fs.ErrPermission):
		fail(w, http.StatusForbidden, "permission", "The app has no permission to open this folder.")
	default:
		fail(w, http.StatusBadRequest, "folder", "This folder cannot be opened.")
	}
}

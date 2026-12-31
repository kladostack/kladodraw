package server

import (
	"errors"
	"io/fs"
	"net/http"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/store"
)

func (s *Server) listBackups(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	place, id := drawings.Key(r.PathValue("name"))
	backups, err := s.config.Backups(place, id)
	if err != nil {
		failBackup(w, err)
		return
	}
	reply(w, http.StatusOK, backups)
}

func (s *Server) getBackup(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	place, id := drawings.Key(r.PathValue("name"))
	data, err := s.config.Backup(place, id, r.PathValue("id"))
	if err != nil {
		failBackup(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

// saveBackup takes the content from the page, because the file may have changed
// again since the page read it.
func (s *Server) saveBackup(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	data, ok := readJSON(w, r)
	if !ok {
		return
	}
	place, id := drawings.Key(r.PathValue("name"))
	if err := s.config.SaveBackup(place, id, r.URL.Query().Get("reason"), data); err != nil {
		failBackup(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func failBackup(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, config.ErrBackup):
		fail(w, http.StatusBadRequest, "backup", "This backup cannot be used.")
	case errors.Is(err, fs.ErrNotExist):
		fail(w, http.StatusNotFound, "not-found", "This backup was removed.")
	default:
		fail(w, http.StatusInternalServerError, "failed", "The backup could not be read or written.")
	}
}

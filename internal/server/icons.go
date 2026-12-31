package server

import (
	"errors"
	"io/fs"
	"net/http"

	"github.com/kladostack/kladodraw/internal/config"
)

func (s *Server) listIconSets(w http.ResponseWriter, _ *http.Request) {
	ids, err := s.config.IconSets()
	if err != nil {
		failIcons(w, err)
		return
	}
	reply(w, http.StatusOK, ids)
}

func (s *Server) getIconSet(w http.ResponseWriter, r *http.Request) {
	data, err := s.config.IconSet(r.PathValue("id"))
	if err != nil {
		failIcons(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

func (s *Server) putIconSet(w http.ResponseWriter, r *http.Request) {
	data, ok := readJSON(w, r)
	if !ok {
		return
	}
	if err := s.config.SaveIconSet(r.PathValue("id"), data); err != nil {
		failIcons(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deleteIconSet(w http.ResponseWriter, r *http.Request) {
	if err := s.config.DeleteIconSet(r.PathValue("id")); err != nil {
		failIcons(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func failIcons(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, config.ErrIconSet):
		fail(w, http.StatusBadRequest, "icons", "This icon set cannot be used.")
	case errors.Is(err, fs.ErrNotExist):
		fail(w, http.StatusNotFound, "not-found", "The icon set was removed.")
	default:
		fail(w, http.StatusInternalServerError, "failed", "The icons could not be read or written.")
	}
}

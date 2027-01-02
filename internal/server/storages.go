package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/store"
)

// driveCheck is how long a link waits to learn whether the sign-in still works.
const driveCheck = 10 * time.Second

// linkOpen is how long the user waits for a linked drawing before a message.
const linkOpen = 30 * time.Second

// inStorage serves a storage by its name, also when it is not the one in use. Links
// between drawings need this, because they can lead from one to the other.
func (s *Server) inStorage(handle func(store.Store, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		storage := r.PathValue("storage")
		if storage != config.StorageDrive && storage != config.StorageFolder {
			http.NotFound(w, r)
			return
		}
		isDrive := storage == config.StorageDrive
		if isDrive && !s.checkDrive(w, r) {
			return
		}
		now, done := s.useIn(isDrive)
		defer done()
		switch {
		case now.store == nil && isDrive: // disconnected a moment ago
			failWith(w, store.ErrSignIn)
		case now.store == nil:
			fail(w, http.StatusConflict, "no-folder", "No folder is chosen on this computer yet. Switch to This computer once to choose one.")
		default:
			handle(now.store, w, r)
		}
	}
}

// checkDrive answers the request itself when Google Drive cannot be used. Without a
// connection it can, because there are copies on this computer.
func (s *Server) checkDrive(w http.ResponseWriter, r *http.Request) bool {
	s.mu.RLock()
	now, problem := s.drive, s.driveProblem
	s.mu.RUnlock()
	switch {
	case !google.Available():
		fail(w, http.StatusConflict, "no-google", "This copy of Kladodraw was built without Google Drive.")
		return false
	case problem != "":
		fail(w, http.StatusConflict, "drive", problem)
		return false
	case now == nil:
		fail(w, http.StatusConflict, "sign-in", "Sign in to Google Drive first.")
		return false
	}
	ctx, cancel := context.WithTimeout(r.Context(), driveCheck)
	defer cancel()
	if errors.Is(now.session.Check(ctx), google.ErrSignIn) {
		failWith(w, store.ErrSignIn)
		return false
	}
	return true
}

// remote is a store that can lose its connection. A list of it still has the
// drawings that are known on this computer.
type remote interface {
	SignedOut() bool
	Offline() bool
}

func listForLink(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	list, err := drawings.List(r.Context())
	if far, ok := drawings.(remote); ok && err == nil {
		switch {
		case far.SignedOut():
			err = store.ErrSignIn
		case far.Offline() && len(list) == 0:
			err = store.ErrOffline // an empty list would look like there is nothing
		case far.Offline():
			w.Header().Set("X-State", string(store.Offline))
		}
	}
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, http.StatusOK, list)
}

// findDrawing tells whether a drawing can be opened. It reads the drawing, so that
// Google Drive has a copy here before the page leaves the open one.
func (s *Server) findDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), linkOpen)
	defer cancel()
	if _, _, err := drawings.Read(ctx, r.PathValue("name")); err != nil {
		failWith(w, err)
		return
	}
	// A copy can be read without a sign-in. Google may have ended it just now.
	if r.PathValue("storage") == config.StorageDrive && !s.checkDrive(w, r) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// createDrawing never replaces a drawing.
func createDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	r.Header.Del("If-Match")
	r.Header.Set("If-None-Match", "*")
	saveDrawing(drawings, w, r)
}

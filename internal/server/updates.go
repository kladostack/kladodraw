package server

import (
	"net/http"

	"github.com/kladostack/kladodraw/internal/update"
)

// checkForUpdates contacts GitHub, so the page asks only when the user clicks.
func (s *Server) checkForUpdates(w http.ResponseWriter, r *http.Request) {
	result, err := update.Check(r.Context())
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "unreachable", "GitHub could not be reached. Try again later.")
		return
	}
	reply(w, http.StatusOK, result)
}

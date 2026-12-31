// Package server serves the page and its API on this machine only.
package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"path/filepath"
	"strings"
	"sync"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/store"
	"github.com/kladostack/kladodraw/internal/store/local"
)

const maxBody = 512 << 20

// The page may only talk to this server. Images and fonts can also come from the
// drawing itself, and the font tools need WebAssembly.
const contentSecurityPolicy = "default-src 'none'; " +
	"script-src 'self' 'wasm-unsafe-eval'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; " +
	"font-src 'self' data:; " +
	"connect-src 'self' data: blob:; " +
	"worker-src 'self' blob:; " +
	"manifest-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

type Server struct {
	page   fs.FS
	config *config.Dir
	token  string
	hosts  map[string]bool

	mu     sync.RWMutex
	folder string
	store  store.Store
	close  func() error
}

// New prepares a server for the given port. The folder from the settings is
// opened when it is still there.
func New(page fs.FS, dir *config.Dir, port string) *Server {
	s := &Server{
		page:   page,
		config: dir,
		token:  rand.Text(),
		hosts:  map[string]bool{"127.0.0.1:" + port: true, "localhost:" + port: true},
	}
	if folder := dir.Settings().Folder; folder != "" {
		_ = s.openFolder(folder) // the page asks for a folder when this fails
	}
	return s
}

// Token is the secret of this run. The start link is the only place to show it.
func (s *Server) Token() string { return s.token }

func (s *Server) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.close == nil {
		return nil
	}
	return s.close()
}

func (s *Server) openFolder(folder string) error {
	opened, err := local.Open(folder)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Not closed at once, because another request may still be using it.
	s.folder, s.store, s.close = folder, opened, opened.Close
	return nil
}

func (s *Server) current() (string, store.Store) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.folder, s.store
}

func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /api/state", s.getState)
	api.HandleFunc("PATCH /api/settings", s.patchSettings)
	api.HandleFunc("GET /api/folders", s.listFolders)
	api.HandleFunc("PUT /api/folder", s.chooseFolder)
	api.HandleFunc("GET /api/library", s.getLibrary)
	api.HandleFunc("PUT /api/library", s.putLibrary)
	api.HandleFunc("GET /api/icons", s.listIconSets)
	api.HandleFunc("GET /api/icons/{id}", s.getIconSet)
	api.HandleFunc("PUT /api/icons/{id}", s.putIconSet)
	api.HandleFunc("DELETE /api/icons/{id}", s.deleteIconSet)
	api.HandleFunc("GET /api/drawings", s.withStore(listDrawings))
	api.HandleFunc("GET /api/drawings/{name}", s.withStore(readDrawing))
	api.HandleFunc("PUT /api/drawings/{name}", s.withStore(saveDrawing))
	api.HandleFunc("DELETE /api/drawings/{name}", s.withStore(deleteDrawing))
	api.HandleFunc("GET /api/drawings/{name}/revision", s.withStore(readRevision))
	api.HandleFunc("POST /api/drawings/{name}/rename", s.withStore(s.renameDrawing))
	api.HandleFunc("GET /api/drawings/{name}/backups", s.withStore(s.listBackups))
	api.HandleFunc("GET /api/drawings/{name}/backups/{id}", s.withStore(s.getBackup))
	api.HandleFunc("POST /api/drawings/{name}/backups", s.withStore(s.saveBackup))

	mux := http.NewServeMux()
	mux.Handle("/api/", s.requireToken(api))
	mux.HandleFunc("/", s.servePage)
	return s.requireLocal(mux)
}

// requireLocal rejects requests that another website sends to this server. A
// foreign name in Host means that its address was pointed at this machine.
func (s *Server) requireLocal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := w.Header()
		header.Set("Content-Security-Policy", contentSecurityPolicy)
		header.Set("X-Content-Type-Options", "nosniff")
		header.Set("Referrer-Policy", "no-referrer")
		header.Set("Cross-Origin-Opener-Policy", "same-origin")
		header.Set("Cross-Origin-Resource-Policy", "same-origin")
		header.Set("Cache-Control", "no-store")

		origin := r.Header.Get("Origin")
		sameOrigin := origin == "" || origin == "http://"+r.Host
		if !s.hosts[r.Host] || !sameOrigin {
			fail(w, http.StatusForbidden, "forbidden", "This address is not allowed.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireToken(next http.Handler) http.Handler {
	want := []byte("Bearer " + s.token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), want) != 1 {
			fail(w, http.StatusUnauthorized, "token", "This page belongs to an earlier start of the app.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxBody)
		next.ServeHTTP(w, r)
	})
}

func (s *Server) servePage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	if _, err := fs.Stat(s.page, "index.html"); err != nil {
		http.Error(w, "The page is not built yet. Run \"npm run build\" in the web folder.", http.StatusNotFound)
		return
	}
	info, err := fs.Stat(s.page, name)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	if strings.HasPrefix(name, "assets/") { // the name changes with the content
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	http.ServeFileFS(w, r, s.page, name)
}

type state struct {
	config.Settings
	// SavedFolder is set when the folder from the last run cannot be opened.
	SavedFolder string `json:"savedFolder,omitempty"`
}

func (s *Server) getState(w http.ResponseWriter, _ *http.Request) {
	result := state{Settings: s.config.Settings()}
	folder, _ := s.current()
	if folder == "" {
		result.SavedFolder = result.Folder
	}
	result.Folder = folder
	reply(w, http.StatusOK, result)
}

func (s *Server) patchSettings(w http.ResponseWriter, r *http.Request) {
	var change struct{ LastDrawing, Theme *string }
	if !decode(w, r, &change) {
		return
	}
	err := s.config.Update(func(settings *config.Settings) {
		if change.LastDrawing != nil {
			settings.LastDrawing = *change.LastDrawing
		}
		if change.Theme != nil {
			settings.Theme = *change.Theme
		}
	})
	if err != nil {
		failWith(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) getLibrary(w http.ResponseWriter, _ *http.Request) {
	data, err := s.config.Library()
	if err != nil {
		failWith(w, err)
		return
	}
	if data == nil {
		data = []byte("null")
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

func (s *Server) putLibrary(w http.ResponseWriter, r *http.Request) {
	data, ok := readJSON(w, r)
	if !ok {
		return
	}
	if err := s.config.SaveLibrary(data); err != nil {
		failWith(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) chooseFolder(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Path   string
		Create bool
	}
	if !decode(w, r, &request) {
		return
	}
	if !filepath.IsAbs(request.Path) {
		fail(w, http.StatusBadRequest, "path", "Enter the full path of a folder.")
		return
	}
	folder := filepath.Clean(request.Path)
	if request.Create {
		if err := makeFolder(folder); err != nil {
			failFolder(w, err)
			return
		}
	}
	if err := s.openFolder(folder); err != nil {
		failFolder(w, err)
		return
	}
	err := s.config.Update(func(settings *config.Settings) {
		if settings.Folder != folder {
			settings.Folder, settings.LastDrawing = folder, ""
		}
	})
	if err != nil {
		failWith(w, err)
		return
	}
	s.getState(w, r)
}

func (s *Server) withStore(handle func(store.Store, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, drawings := s.current()
		if drawings == nil {
			fail(w, http.StatusConflict, "no-folder", "Choose a folder first.")
			return
		}
		handle(drawings, w, r)
	}
}

func listDrawings(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	list, err := drawings.List(r.Context())
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, http.StatusOK, list)
}

func readDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	data, revision, err := drawings.Read(r.Context(), r.PathValue("name"))
	if err != nil {
		failWith(w, err)
		return
	}
	w.Header().Set("ETag", quote(revision))
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

// readRevision tells whether a drawing changed, without sending it.
func readRevision(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	revision, err := drawings.Revision(r.Context(), r.PathValue("name"))
	if err != nil {
		failWith(w, err)
		return
	}
	w.Header().Set("ETag", quote(revision))
	w.WriteHeader(http.StatusNoContent)
}

// saveDrawing creates a drawing with "If-None-Match: *", and replaces the version
// named in "If-Match" otherwise. One of them is required.
func saveDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	base := store.Revision(strings.Trim(r.Header.Get("If-Match"), `"`))
	create := r.Header.Get("If-None-Match") == "*"
	if create == (base != "") {
		fail(w, http.StatusPreconditionRequired, "revision", "The save does not say which version it replaces.")
		return
	}
	data, ok := readJSON(w, r)
	if !ok {
		return
	}
	var revision store.Revision
	var err error
	if create {
		revision, err = drawings.Create(r.Context(), r.PathValue("name"), data)
	} else {
		revision, err = drawings.Write(r.Context(), r.PathValue("name"), data, base)
	}
	if err != nil {
		failWith(w, err)
		return
	}
	w.Header().Set("ETag", quote(revision))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) renameDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	var request struct{ Name string }
	if !decode(w, r, &request) {
		return
	}
	if err := drawings.Rename(r.Context(), r.PathValue("name"), request.Name); err != nil {
		failWith(w, err)
		return
	}
	// The drawing has its new name already, so this cannot undo the rename.
	folder, _ := s.current()
	_ = s.config.MoveBackups(folder, r.PathValue("name"), request.Name)
	w.WriteHeader(http.StatusNoContent)
}

// deleteDrawing removes the version named in "If-Match", and no other.
func deleteDrawing(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	base := store.Revision(strings.Trim(r.Header.Get("If-Match"), `"`))
	if base == "" {
		fail(w, http.StatusPreconditionRequired, "revision", "The request does not say which version it removes.")
		return
	}
	if err := drawings.Delete(r.Context(), r.PathValue("name"), base); err != nil {
		failWith(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func quote(revision store.Revision) string { return `"` + string(revision) + `"` }

// readJSON returns the body as it was sent. A body that was cut off is rejected,
// so it can never replace a drawing.
func readJSON(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	data, err := io.ReadAll(r.Body)
	if err != nil || !json.Valid(data) {
		fail(w, http.StatusBadRequest, "body", "The data is incomplete or too large.")
		return nil, false
	}
	return data, true
}

func decode(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(r.Body).Decode(into); err != nil {
		fail(w, http.StatusBadRequest, "body", "The request is not valid.")
		return false
	}
	return true
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

type failure struct {
	err     error
	status  int
	code    string
	message string
}

var failures = []failure{
	{store.ErrNotFound, http.StatusNotFound, "not-found", "The drawing was moved or deleted."},
	{store.ErrExists, http.StatusConflict, "exists", "A drawing with this name already exists."},
	{store.ErrChanged, http.StatusConflict, "changed", "The drawing was changed somewhere else."},
	{store.ErrInvalidName, http.StatusBadRequest, "name", "This name cannot be used. Avoid the characters < > : \" / \\ | ? *"},
	{fs.ErrPermission, http.StatusForbidden, "permission", "The app has no permission to do this in the folder."},
}

func failWith(w http.ResponseWriter, err error) {
	for _, known := range failures {
		if errors.Is(err, known.err) {
			fail(w, known.status, known.code, known.message)
			return
		}
	}
	fail(w, http.StatusInternalServerError, "failed", "The folder could not be read or written. Check that it is available and has free space.")
}

func fail(w http.ResponseWriter, status int, code, message string) {
	reply(w, status, map[string]string{"code": code, "message": message})
}

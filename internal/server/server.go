// Package server serves the page and its API on this machine only.
package server

import (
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
	"github.com/kladostack/kladodraw/internal/update"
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
	local  *local.Store
	// localUse counts the requests that use local. Each opened folder has its own.
	localUse *sync.WaitGroup
	drive    *connection
	// driveProblem says why the connected Google Drive could not be opened.
	driveProblem string
	useDrive     bool
	visit        *visit

	tabs tabs
	// openPage shows the app in the browser. It is nil when the user does that.
	openPage func() error
	build    string
}

// New prepares a server that this machine reaches on the given ports. There are two
// when a container publishes its port as another one. The folder from the settings
// is opened when it is still there.
func New(page fs.FS, dir *config.Dir, token string, ports ...string) *Server {
	s := &Server{
		page:   page,
		config: dir,
		token:  token,
		hosts:  map[string]bool{},
		tabs:   tabs{open: map[string]bool{}, changed: make(chan struct{})},
	}
	for _, port := range ports {
		for _, name := range []string{"127.0.0.1", "localhost"} {
			s.hosts[name+":"+port] = true
			if port == "80" { // browsers leave this one out
				s.hosts[name] = true
			}
		}
	}
	if folder := dir.Settings().Folder; folder != "" {
		_ = s.openFolder(folder) // the page asks for a folder when this fails
	}
	s.reopenDrive()
	s.useDrive = dir.Settings().Storage == config.StorageDrive
	return s
}

func (s *Server) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var err error
	if s.local != nil {
		err = s.local.Close()
	}
	if s.drive != nil {
		err = errors.Join(err, s.drive.store.Close())
	}
	return err
}

func (s *Server) openFolder(folder string) error {
	opened, err := local.Open(folder)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if old, use := s.local, s.localUse; old != nil {
		// Another request may still be using it. Windows keeps an open folder from
		// being renamed or deleted, so it is closed after the last one.
		go func() {
			use.Wait()
			_ = old.Close()
		}()
	}
	s.folder, s.local, s.localUse = folder, opened, new(sync.WaitGroup)
	return nil
}

// place is where the drawings are now.
type place struct {
	// id changes with the place, so that a page of another one is noticed.
	id    string
	label string
	store store.Store
}

func (s *Server) current() place {
	now, done := s.use()
	done()
	return now
}

// use is current for a request that reads or writes there. The folder stays open
// until done is called, also when another one is chosen meanwhile.
func (s *Server) use() (now place, done func()) {
	s.mu.RLock()
	useDrive := s.useDrive
	s.mu.RUnlock()
	return s.useIn(useDrive)
}

// useIn is use for Google Drive or for the folder, whichever is in use.
func (s *Server) useIn(useDrive bool) (now place, done func()) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	now = s.place(useDrive)
	if now.store == nil || useDrive {
		return now, func() {}
	}
	s.localUse.Add(1)
	return now, s.localUse.Done
}

// place needs the lock.
func (s *Server) place(useDrive bool) place {
	switch {
	case useDrive && s.drive != nil:
		return place{placeID("drive", s.drive.session.Account.ID), "Google Drive, " + s.drive.session.Account.Email, s.drive.store}
	case !useDrive && s.local != nil:
		return place{placeID("folder", s.folder), s.folder, s.local}
	}
	return place{}
}

func placeID(kind, name string) string {
	return string(store.RevisionOf([]byte(kind + "\x00" + name)))[:16]
}

func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /api/state", s.getState)
	api.HandleFunc("PATCH /api/settings", s.patchSettings)
	api.HandleFunc("GET /api/folders", s.listFolders)
	api.HandleFunc("PUT /api/folder", s.chooseFolder)
	api.HandleFunc("GET /api/google", s.getGoogle)
	api.HandleFunc("POST /api/google/sign-in", s.startSignIn)
	api.HandleFunc("POST /api/google/use", s.chooseDrive)
	api.HandleFunc("POST /api/google/disconnect", s.disconnect)
	api.HandleFunc("POST /api/updates", s.checkForUpdates)
	api.HandleFunc("PUT /api/tabs/{id}", s.addTab)
	api.HandleFunc("DELETE /api/tabs/{id}", s.removeTab)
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
	api.HandleFunc("GET /api/drawings/{name}/newer", s.withStore(readNewer))
	api.HandleFunc("POST /api/drawings/{name}/rename", s.withStore(s.renameDrawing))
	api.HandleFunc("GET /api/drawings/{name}/backups", s.withStore(s.listBackups))
	api.HandleFunc("GET /api/drawings/{name}/backups/{id}", s.withStore(s.getBackup))
	api.HandleFunc("POST /api/drawings/{name}/backups", s.withStore(s.saveBackup))

	api.HandleFunc("GET /api/storages/{storage}/drawings", s.inStorage(listForLink))
	api.HandleFunc("GET /api/storages/{storage}/drawings/{name}", s.inStorage(s.findDrawing))
	api.HandleFunc("PUT /api/storages/{storage}/drawings/{name}", s.inStorage(createDrawing))

	mux := http.NewServeMux()
	mux.Handle("/api/", s.requireToken(api))
	// Google sends the browser here, so there is no session token. The secret
	// state of the sign-in takes its place.
	mux.HandleFunc("GET /google/callback", s.finishSignIn)
	mux.HandleFunc("GET /google/done", s.showSignInResult)
	mux.HandleFunc("POST "+openPath, s.openTab)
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
		if isReplaced, _ := s.tabs.replaced(); isReplaced {
			w.Header().Set(replacedHeader, "true")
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
	// Place names where the drawings are, for the user.
	Place   string `json:"place"`
	PlaceID string `json:"placeId"`
	// Version is empty in a build that is not a release.
	Version string `json:"version"`
}

func (s *Server) getState(w http.ResponseWriter, _ *http.Request) {
	result := state{Settings: s.config.Settings(), Version: update.Version}
	s.mu.RLock()
	folder := s.folder
	s.mu.RUnlock()
	if folder == "" {
		result.SavedFolder = result.Folder
	}
	now := s.current()
	result.Folder, result.Place, result.PlaceID = folder, now.label, now.id
	if result.Storage == "" {
		result.Storage = config.StorageFolder
	}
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
		if settings.Folder != folder || settings.Storage == config.StorageDrive {
			settings.Folder, settings.LastDrawing = folder, ""
		}
		if settings.Storage != "" {
			settings.Storage = config.StorageFolder
		}
	})
	if err != nil {
		failWith(w, err)
		return
	}
	s.mu.Lock()
	s.useDrive = false
	s.mu.Unlock()
	s.getState(w, r)
}

func (s *Server) withStore(handle func(store.Store, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		now, done := s.use()
		defer done()
		if now.store == nil {
			fail(w, http.StatusConflict, "no-folder", "Choose a folder first.")
			return
		}
		// The same name can be another drawing in another place.
		if from := r.Header.Get("X-Place"); from != "" && from != now.id {
			fail(w, http.StatusConflict, "place", "Another window changed where the drawings are kept. Load this page again.")
			return
		}
		handle(now.store, w, r)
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
	setStatus(w, drawings.Status(r.PathValue("name")))
	_, _ = w.Write(data)
}

func setStatus(w http.ResponseWriter, status store.Status) {
	w.Header().Set("X-State", string(status.State))
	if status.ReadOnly {
		w.Header().Set("X-Read-Only", "true")
	}
}

// readNewer returns what replaced the version in "known", and what to compare
// both with when the page cannot know that.
func readNewer(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	newer, err := drawings.Newer(r.Context(), r.PathValue("name"), store.Revision(strings.Trim(r.URL.Query().Get("known"), `"`)))
	if err != nil {
		failWith(w, err)
		return
	}
	answer := struct {
		Content  string  `json:"content"`
		Revision string  `json:"revision"`
		Base     *string `json:"base"`
	}{Content: string(newer.Content), Revision: quote(newer.Revision)}
	if newer.Base != nil {
		base := string(newer.Base)
		answer.Base = &base
	}
	reply(w, http.StatusOK, answer)
}

// readRevision tells whether a drawing changed, without sending it.
func readRevision(drawings store.Store, w http.ResponseWriter, r *http.Request) {
	revision, err := drawings.Revision(r.Context(), r.PathValue("name"))
	if err != nil {
		failWith(w, err)
		return
	}
	w.Header().Set("ETag", quote(revision))
	setStatus(w, drawings.Status(r.PathValue("name")))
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
	place, before := drawings.Key(r.PathValue("name"))
	if err := drawings.Rename(r.Context(), r.PathValue("name"), request.Name); err != nil {
		failWith(w, err)
		return
	}
	// The drawing has its new name already, so this cannot undo the rename.
	_, after := drawings.Key(request.Name)
	_ = s.config.MoveBackups(place, before, after)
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
	{store.ErrReadOnly, http.StatusForbidden, "read-only", "You may only view this drawing."},
	{store.ErrOffline, http.StatusServiceUnavailable, "unreachable", "This needs a connection to Google Drive. Try again when you are online."},
	{store.ErrSignIn, http.StatusConflict, "sign-in", "Sign in to Google Drive again first."},
	{fs.ErrPermission, http.StatusForbidden, "permission", "The app has no permission to do this in the folder."},
}

func failWith(w http.ResponseWriter, err error) {
	for _, known := range failures {
		if errors.Is(err, known.err) {
			fail(w, known.status, known.code, known.message)
			return
		}
	}
	fail(w, http.StatusInternalServerError, "failed", "The drawing could not be read or written. Check that the storage is available and has free space.")
}

func fail(w http.ResponseWriter, status int, code, message string) {
	reply(w, status, map[string]string{"code": code, "message": message})
}

package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
)

const host = "127.0.0.1:8099"

type app struct {
	*testing.T
	server  *Server
	handler http.Handler
	folder  string
}

func start(t *testing.T) *app {
	t.Helper()
	dir, err := config.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	page := fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}, "assets/a.js": {Data: []byte("1")}}
	s := New(page, dir, NewToken(), "8099")
	a := &app{T: t, server: s, handler: s.Handler(), folder: t.TempDir()}
	t.Cleanup(func() { _ = s.Close(); _ = dir.Close() })
	return a
}

func (a *app) do(method, path, body string, headers ...string) *httptest.ResponseRecorder {
	a.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = host
	r.Header.Set("Authorization", "Bearer "+a.server.token)
	for i := 0; i < len(headers); i += 2 {
		if headers[i] == "Host" {
			r.Host = headers[i+1]
		} else {
			r.Header.Set(headers[i], headers[i+1])
		}
	}
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	return w
}

func (a *app) want(w *httptest.ResponseRecorder, status int) *httptest.ResponseRecorder {
	a.Helper()
	if w.Code != status {
		a.Fatalf("status %d, want %d: %s", w.Code, status, w.Body)
	}
	return w
}

func (a *app) choose() {
	a.Helper()
	body, _ := json.Marshal(map[string]string{"path": a.folder})
	a.want(a.do("PUT", "/api/folder", string(body)), 200)
}

func TestEveryAPICallNeedsTheToken(t *testing.T) {
	a := start(t)
	a.choose()
	calls := [][2]string{
		{"GET", "/api/state"}, {"PATCH", "/api/settings"}, {"GET", "/api/folders"}, {"PUT", "/api/folder"},
		{"GET", "/api/library"}, {"PUT", "/api/library"}, {"GET", "/api/drawings"}, {"GET", "/api/drawings/a.kladodraw"},
		{"PUT", "/api/drawings/a.kladodraw"}, {"POST", "/api/drawings/a.kladodraw/rename"}, {"GET", "/api/unknown"},
		{"DELETE", "/api/drawings/a.kladodraw"}, {"GET", "/api/drawings/a.kladodraw/revision"},
		{"GET", "/api/drawings/a.kladodraw/backups"}, {"GET", "/api/drawings/a.kladodraw/backups/a"},
		{"POST", "/api/drawings/a.kladodraw/backups"},
		{"GET", "/api/icons"}, {"GET", "/api/icons/a"}, {"PUT", "/api/icons/a"}, {"DELETE", "/api/icons/a"},
		{"GET", "/api/drawings/a.kladodraw/newer"}, {"PUT", "/api/tabs/a"}, {"DELETE", "/api/tabs/a"},
		{"GET", "/api/google"}, {"POST", "/api/google/sign-in"},
		{"POST", "/api/google/use"}, {"POST", "/api/google/disconnect"}, {"POST", "/api/updates"},
		{"GET", "/api/storages/folder/drawings"}, {"GET", "/api/storages/folder/drawings/a.kladodraw"},
		{"PUT", "/api/storages/folder/drawings/a.kladodraw"},
	}
	for _, call := range calls {
		for _, token := range []string{"", "Bearer ", "Bearer wrong", a.server.token} {
			w := a.do(call[0], call[1], "{}", "Authorization", token)
			if w.Code != http.StatusUnauthorized {
				t.Errorf("%s %s with a wrong token: %d", call[0], call[1], w.Code)
			}
		}
	}
}

func TestOtherWebsitesAreRejected(t *testing.T) {
	a := start(t)
	for _, bad := range [][]string{
		{"Host", "example.com"},
		{"Host", "example.com:8099"},
		{"Host", "127.0.0.1:1"},
		{"Origin", "http://example.com"},
		{"Origin", "http://127.0.0.1:1"},
		{"Origin", "null"},
	} {
		a.want(a.do("GET", "/api/state", "", bad...), http.StatusForbidden)
		a.want(a.do("GET", "/", "", bad...), http.StatusForbidden)
	}
	a.want(a.do("GET", "/api/state", "", "Origin", "http://"+host), 200)
	a.want(a.do("GET", "/api/state", "", "Host", "localhost:8099", "Origin", "http://localhost:8099"), 200)
}

func TestPageHasAContentSecurityPolicy(t *testing.T) {
	a := start(t)
	w := a.want(a.do("GET", "/", "", "Authorization", ""), 200)
	policy := w.Header().Get("Content-Security-Policy")
	if !strings.Contains(policy, "default-src 'none'") || strings.Contains(policy, "http") {
		t.Fatalf("policy = %q", policy)
	}
	if strings.Contains(w.Body.String(), a.server.token) {
		t.Fatal("the page holds the token")
	}
	a.want(a.do("GET", "/assets/a.js", ""), 200)
	a.want(a.do("GET", "/assets", ""), 404)
	a.want(a.do("GET", "/missing", ""), 404)
}

func TestSaveNeedsTheVersionItReplaces(t *testing.T) {
	a := start(t)
	a.want(a.do("GET", "/api/drawings", ""), http.StatusConflict) // no folder yet
	a.choose()
	const path = "/api/drawings/Plan%20A.kladodraw"
	a.want(a.do("PUT", path, `{}`), http.StatusPreconditionRequired)
	first := a.want(a.do("PUT", path, `{"a":1}`, "If-None-Match", "*"), 204).Header().Get("ETag")
	a.want(a.do("PUT", path, `{"a":2}`, "If-None-Match", "*"), http.StatusConflict)
	second := a.want(a.do("PUT", path, `{"a":2}`, "If-Match", first), 204).Header().Get("ETag")
	a.want(a.do("PUT", path, `{"a":3}`, "If-Match", first), http.StatusConflict)

	w := a.want(a.do("GET", path, ""), 200)
	if w.Body.String() != `{"a":2}` || w.Header().Get("ETag") != second {
		t.Fatalf("drawing = %s, %s", w.Body, w.Header().Get("ETag"))
	}
}

func TestCutOffSaveIsRejected(t *testing.T) {
	a := start(t)
	a.choose()
	const path = "/api/drawings/a.kladodraw"
	revision := a.want(a.do("PUT", path, `{"a":1}`, "If-None-Match", "*"), 204).Header().Get("ETag")
	for _, body := range []string{"", `{"a":`} {
		a.want(a.do("PUT", path, body, "If-Match", revision), http.StatusBadRequest)
	}
	if data, _ := os.ReadFile(filepath.Join(a.folder, "a.kladodraw")); string(data) != `{"a":1}` {
		t.Fatalf("drawing = %s", data)
	}
}

func TestEscapedNamesStayInsideTheFolder(t *testing.T) {
	a := start(t)
	a.choose()
	secret := filepath.Join(filepath.Dir(a.folder), "secret.kladodraw")
	if err := os.WriteFile(secret, []byte(`{}`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"..%2Fsecret.kladodraw", "..%5Csecret.kladodraw", "%2E%2E%2Fsecret.kladodraw"} {
		a.want(a.do("GET", "/api/drawings/"+name, ""), http.StatusNotFound)
	}
}

func TestFolderListHoldsNoFiles(t *testing.T) {
	a := start(t)
	for _, name := range []string{"b", "A", ".hidden"} {
		if err := os.Mkdir(filepath.Join(a.folder, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(a.folder, "file.txt"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	r := a.want(a.do("GET", "/api/folders?path="+strings.ReplaceAll(a.folder, `\`, "%5C"), ""), 200)
	var list folderList
	if err := json.Unmarshal(r.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Folders) != 2 || filepath.Base(list.Folders[0]) != "A" || list.Parent != filepath.Dir(a.folder) {
		t.Fatalf("list = %+v", list)
	}
}

func TestMissingFolderIsReported(t *testing.T) {
	a := start(t)
	a.choose()
	path := filepath.Join(a.folder, "gone")
	body, _ := json.Marshal(map[string]any{"path": path})
	a.want(a.do("PUT", "/api/folder", string(body)), http.StatusNotFound)
	create, _ := json.Marshal(map[string]any{"path": path, "create": true})
	a.want(a.do("PUT", "/api/folder", string(create)), 200)
	a.want(a.do("PUT", "/api/folder", `{"path":"relative"}`), http.StatusBadRequest)

	if err := os.Remove(path); err != nil {
		t.Skip(err) // Windows keeps an open folder
	}
	restarted := New(fstest.MapFS{}, a.server.config, NewToken(), "8099")
	b := &app{T: t, server: restarted, handler: restarted.Handler()}
	if w := b.want(b.do("GET", "/api/state", ""), 200); !strings.Contains(w.Body.String(), `"savedFolder"`) {
		t.Fatalf("state = %s", w.Body)
	}
}

func TestReplacedFolderIsClosedAfterItsLastRequest(t *testing.T) {
	a := start(t)
	a.choose()
	old, done := a.server.use()
	a.folder = t.TempDir()
	a.choose()
	time.Sleep(50 * time.Millisecond)
	if _, err := old.store.Create(t.Context(), "a.kladodraw", []byte("{}")); err != nil {
		t.Fatalf("a running save failed: %v", err)
	}
	done()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if _, err := old.store.List(t.Context()); errors.Is(err, os.ErrClosed) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the old folder is still open")
		}
	}
	a.want(a.do("GET", "/api/drawings", ""), 200)
}

func TestIconSets(t *testing.T) {
	a := start(t)
	list := func(want string) {
		t.Helper()
		if got := strings.TrimSpace(a.want(a.do("GET", "/api/icons", ""), 200).Body.String()); got != want {
			t.Fatalf("icon sets = %s, want %s", got, want)
		}
	}
	list(`[]`)
	a.want(a.do("GET", "/api/icons/shapes", ""), 404)
	a.want(a.do("PUT", "/api/icons/shapes", `{"name":"Shapes"}`), 204)
	list(`["shapes"]`)
	a.want(a.do("PUT", "/api/icons/shapes", `{"name":`), 400)
	if got := a.want(a.do("GET", "/api/icons/shapes", ""), 200).Body.String(); got != `{"name":"Shapes"}` {
		t.Fatalf("icon set = %s", got)
	}
	a.want(a.do("DELETE", "/api/icons/shapes", ""), 204)
	a.want(a.do("DELETE", "/api/icons/shapes", ""), 404)
	list(`[]`)
}

func TestIconSetsStayInTheirFolder(t *testing.T) {
	a := start(t)
	for _, id := range []string{"..%2Fconfig", "..%5Cconfig", "a%2Fb", "A", "a.b", strings.Repeat("a", 65)} {
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			a.want(a.do(method, "/api/icons/"+id, `{}`), 400)
		}
	}
}

func TestBackupsOverTheAPI(t *testing.T) {
	a := start(t)
	a.choose()
	const drawing = "/api/drawings/a.kladodraw"
	etag := a.want(a.do("PUT", drawing, "{}", "If-None-Match", "*"), 204).Header().Get("ETag")
	if got := a.want(a.do("GET", drawing+"/revision", ""), 204).Header().Get("ETag"); got != etag {
		t.Fatalf("revision %s, want %s", got, etag)
	}
	a.want(a.do("POST", drawing+"/backups?reason=conflict", `{"half`), 400)
	a.want(a.do("POST", drawing+"/backups?reason=unknown", `{}`), 400)
	a.want(a.do("POST", drawing+"/backups?reason=conflict", `{"a":1}`), 204)
	a.want(a.do("POST", drawing+"/rename", `{"name":"b.kladodraw"}`), 204)

	const renamed = "/api/drawings/b.kladodraw"
	var backups []config.Backup
	if err := json.Unmarshal(a.want(a.do("GET", renamed+"/backups", ""), 200).Body.Bytes(), &backups); err != nil || len(backups) != 1 {
		t.Fatal(backups, err)
	}
	if body := a.want(a.do("GET", renamed+"/backups/"+backups[0].ID, ""), 200).Body.String(); body != `{"a":1}` {
		t.Fatal(body)
	}
	a.want(a.do("DELETE", renamed, ""), 428)
	a.want(a.do("DELETE", renamed, "", "If-Match", `"other"`), 409)
	a.want(a.do("DELETE", renamed, "", "If-Match", etag), 204)
}

// A container listens on one port and is reached on another one.
func TestThePublishedPortIsAllowedToo(t *testing.T) {
	a := start(t)
	s := New(nil, a.server.config, NewToken(), "9000", "8080")
	defer s.Close()
	a.server, a.handler = s, s.Handler()
	for _, good := range []string{"127.0.0.1:9000", "localhost:9000", "127.0.0.1:8080"} {
		a.want(a.do("GET", "/api/state", "", "Host", good, "Origin", "http://"+good), 200)
	}
	for _, bad := range []string{"127.0.0.1:9001", "127.0.0.1", "0.0.0.0:8080", "192.0.2.1:8080", "drawings.example.com:9000"} {
		a.want(a.do("GET", "/api/state", "", "Host", bad), http.StatusForbidden)
	}
	a.want(a.do("GET", "/api/state", "", "Host", "127.0.0.1:9000", "Origin", "http://127.0.0.1:8080"), http.StatusForbidden)
}

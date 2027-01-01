package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/google/fake"
)

const content = `{"type":"kladodraw","elements":[]}`

type driveApp struct {
	*app
	google *fake.Google
	config string
	dir    *config.Dir
}

func startWithGoogle(t *testing.T) *driveApp {
	t.Helper()
	keyring.MockInit()
	g := fake.New()
	server := httptest.NewServer(g)
	t.Cleanup(server.Close)
	google.UseServer(server.URL)
	a := &driveApp{app: &app{T: t, folder: t.TempDir()}, google: g, config: t.TempDir()}
	a.run()
	t.Cleanup(a.stop)
	return a
}

func (a *driveApp) run() {
	a.Helper()
	dir, err := config.Open(a.config)
	if err != nil {
		a.Fatal(err)
	}
	a.dir, a.server = dir, New(nil, dir, NewToken(), "8099")
	a.handler = a.server.Handler()
}

func (a *driveApp) stop() { _ = a.server.Close(); _ = a.dir.Close() }

// ask starts a sign-in and returns the address that Google sends the browser to.
func (a *driveApp) ask(pick bool) string {
	a.Helper()
	body, _ := json.Marshal(map[string]bool{"pick": pick})
	var answer struct{ Link string }
	a.read(a.want(a.do("POST", "/api/google/sign-in", string(body)), 200), &answer)
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := browser.Get(answer.Link)
	if err != nil {
		a.Fatal(err)
	}
	response.Body.Close()
	back, err := url.Parse(response.Header.Get("Location"))
	if err != nil || back.Host != host {
		a.Fatalf("Google sends the browser to another address: %v", err)
	}
	return back.RequestURI()
}

// visit opens an address as the browser does, without the session token.
func (a *driveApp) visit(address string) *httptest.ResponseRecorder {
	a.Helper()
	return a.do("GET", address, "", "Authorization", "")
}

func (a *driveApp) connect() {
	a.Helper()
	a.want(a.visit(a.ask(false)), http.StatusSeeOther)
	if now := a.status(); now.Account != "first@example.com" || now.Visit.State != "done" {
		a.Fatalf("not connected: %+v", now)
	}
	a.want(a.do("POST", "/api/google/use", "{}"), 200)
}

func (a *driveApp) read(w *httptest.ResponseRecorder, into any) {
	a.Helper()
	if err := json.Unmarshal(w.Body.Bytes(), into); err != nil {
		a.Fatal(err)
	}
}

func (a *driveApp) status() (now googleState) {
	a.Helper()
	a.read(a.want(a.do("GET", "/api/google", ""), 200), &now)
	return now
}

func (a *driveApp) state() (now state) {
	a.Helper()
	a.read(a.want(a.do("GET", "/api/state", ""), 200), &now)
	return now
}

// This runs first, because the other tests add a client to the build.
func TestABuildWithoutGoogle(t *testing.T) {
	if google.Available() {
		t.Skip("another test added a client")
	}
	a := start(t)
	a.choose()
	a.want(a.do("POST", "/api/google/sign-in", "{}"), http.StatusConflict)
	a.want(a.do("POST", "/api/google/use", "{}"), http.StatusConflict)
	a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*"), 204)
}

func TestSignInAcceptsOneAnswerWithItsState(t *testing.T) {
	a := startWithGoogle(t)
	a.want(a.visit("/google/callback?code=x&state="), http.StatusBadRequest)
	back := a.ask(false)
	forged, _ := url.Parse(back)
	query := forged.Query()
	for _, state := range []string{"", "wrong"} {
		query.Set("state", state)
		a.want(a.visit("/google/callback?"+query.Encode()), http.StatusBadRequest)
	}
	if now := a.status(); now.Account != "" || now.Visit.State != "waiting" {
		t.Fatalf("a forged answer counted: %+v", now)
	}
	w := a.want(a.visit(back), http.StatusSeeOther)
	if to := w.Header().Get("Location"); to != "/google/done" {
		t.Errorf("the answer stays in the address: %s", to)
	}
	a.want(a.visit(back), http.StatusBadRequest)
	if page := a.want(a.visit("/google/done"), 200).Body.String(); !strings.Contains(page, "Google Drive is connected.") {
		t.Error("the result is not shown")
	}
	// Only the last of two sign-ins counts.
	older, newer := a.ask(false), a.ask(false)
	a.want(a.visit(older), http.StatusBadRequest)
	a.want(a.visit(newer), http.StatusSeeOther)
}

func TestAnotherAccountIsRefused(t *testing.T) {
	a := startWithGoogle(t)
	a.connect()
	a.google.SetAccount("second")
	a.want(a.visit(a.ask(false)), http.StatusSeeOther)
	if now := a.status(); now.Account != "first@example.com" || now.Visit.State != "failed" {
		t.Fatalf("status = %+v", now)
	}
}

func TestAnswersHoldNoSecrets(t *testing.T) {
	a := startWithGoogle(t)
	a.connect()
	id := a.google.Put("second", "Plan.kladodraw", content)
	a.google.Fail("/drive/v3/files", 500, "backendError")
	a.google.Pick(id)
	a.visit(a.ask(true))
	for _, w := range []*httptest.ResponseRecorder{
		a.do("GET", "/api/google", ""), a.do("GET", "/api/state", ""), a.visit("/google/done"),
	} {
		for _, secret := range []string{"access-", "refresh-", "code-", "test-secret", "SECRET", id} {
			if strings.Contains(w.Body.String(), secret) {
				t.Errorf("an answer holds %q", secret)
			}
		}
	}
	// The sign-in is in the keychain only, and never in the settings folder.
	err := filepath.WalkDir(a.config, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if strings.Contains(string(data), "refresh-") || strings.Contains(string(data), "access-") {
			t.Errorf("%s holds a token", filepath.Base(path))
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestDriveIsStillThereAfterARestart(t *testing.T) {
	a := startWithGoogle(t)
	a.connect()
	a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*"), 204)
	place := a.state().PlaceID
	a.stop()
	a.google.SetOffline(true)
	a.run()
	now := a.state()
	if now.Storage != config.StorageDrive || now.PlaceID != place {
		t.Fatalf("state = %+v", now)
	}
	w := a.want(a.do("GET", "/api/drawings/Plan.kladodraw", ""), 200)
	if w.Body.String() != content {
		t.Fatal("the offline copy is another one")
	}
}

func TestAPageOfAnotherPlaceCannotSave(t *testing.T) {
	a := startWithGoogle(t)
	a.choose()
	folder := a.state().PlaceID
	w := a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*", "X-Place", folder), 204)
	revision := w.Header().Get("ETag")
	a.connect()
	a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*", "X-Place", a.state().PlaceID), 204)

	// Both drawings have the same name and content, so only the place differs.
	w = a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", `{"elements":[1]}`, "If-Match", revision, "X-Place", folder), http.StatusConflict)
	if !strings.Contains(w.Body.String(), `"place"`) {
		t.Errorf("answer = %s", w.Body)
	}
	if got := a.do("GET", "/api/drawings/Plan.kladodraw", "").Body.String(); got != content {
		t.Error("the drawing was replaced")
	}
}

func TestDisconnectKeepsChangesThatAreNowhereElse(t *testing.T) {
	a := startWithGoogle(t)
	a.connect()
	w := a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*"), 204)
	a.google.SetOffline(true)
	const changed = `{"type":"kladodraw","elements":[],"changed":true}`
	a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", changed, "If-Match", w.Header().Get("ETag")), 204)
	a.want(a.do("POST", "/api/google/disconnect", "{}"), http.StatusConflict)
	if now := a.status(); now.Account == "" || now.Waiting != 1 {
		t.Fatalf("status = %+v", now)
	}
	a.want(a.do("POST", "/api/google/disconnect", `{"force":true}`), 200)
	if now := a.status(); now.Account != "" {
		t.Fatal("still connected")
	}
	if now := a.state(); now.Storage != config.StorageFolder || now.PlaceID != "" {
		t.Fatalf("state = %+v", now)
	}
	a.google.SetOffline(false)
	a.connect()
	if got := a.want(a.do("GET", "/api/drawings/Plan.kladodraw", ""), 200).Body.String(); got != changed {
		t.Fatal("the change is lost")
	}
}

func TestGoogleSendsTheBrowserToThePublishedPort(t *testing.T) {
	a := startWithGoogle(t)
	var answer struct{ Link string }
	a.server.hosts["localhost:9000"] = true
	a.read(a.want(a.do("POST", "/api/google/sign-in", "{}", "Host", "localhost:9000"), 200), &answer)
	link, err := url.Parse(answer.Link)
	if err != nil || link.Query().Get("redirect_uri") != "http://127.0.0.1:9000/google/callback" {
		t.Errorf("the sign-in returns to another address: %v", err)
	}
}

// After a start without a keychain, the account is known and the sign-in is gone.
func TestDriveNeedsAValidSignIn(t *testing.T) {
	a := startWithGoogle(t)
	a.connect()
	a.stop()
	keyring.MockInit()
	a.run()
	if w := a.want(a.do("POST", "/api/google/use", "{}"), http.StatusConflict); !strings.Contains(w.Body.String(), `"sign-in"`) {
		t.Errorf("the page does not learn why: %s", w.Body)
	}
	a.connect()
}

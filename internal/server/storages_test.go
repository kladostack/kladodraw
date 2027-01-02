package server

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/kladostack/kladodraw/internal/config"
)

const other = `{"type":"kladodraw","elements":[],"other":true}`

func (a *app) wantCode(status int, code, method, path string) {
	a.Helper()
	w := a.want(a.do(method, path, content), status)
	if !strings.Contains(w.Body.String(), `"code":"`+code+`"`) {
		a.Errorf("%s %s answers %s, want %q", method, path, w.Body, code)
	}
}

func TestLinksReachTheStorageThatIsNotInUse(t *testing.T) {
	a := startWithGoogle(t)
	a.choose()
	a.want(a.do("PUT", "/api/drawings/Local.kladodraw", content, "If-None-Match", "*"), 204)
	a.connect()
	a.want(a.do("PUT", "/api/storages/drive/drawings/Cloud.kladodraw", content), 204)
	a.want(a.do("PUT", "/api/storages/folder/drawings/New.kladodraw", content), 204)
	if now := a.state(); now.Storage != config.StorageDrive {
		t.Fatalf("a link changed the storage in use to %s", now.Storage)
	}

	for storage, names := range map[string][2]string{"folder": {"Local", "Cloud"}, "drive": {"Cloud", "Local"}} {
		base := "/api/storages/" + storage + "/drawings"
		list := a.want(a.do("GET", base, ""), 200).Body.String()
		if !strings.Contains(list, names[0]) || strings.Contains(list, names[1]) {
			t.Errorf("drawings in %s: %s", storage, list)
		}
		a.want(a.do("GET", base+"/"+names[0]+".kladodraw", ""), 204)
		a.wantCode(http.StatusNotFound, "not-found", "GET", base+"/"+names[1]+".kladodraw")
	}
	a.want(a.do("GET", "/api/storages/else/drawings", ""), http.StatusNotFound)
	secret := filepath.Join(filepath.Dir(a.folder), "secret.kladodraw")
	if err := os.WriteFile(secret, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	a.want(a.do("GET", "/api/storages/folder/drawings/..%2Fsecret.kladodraw", ""), http.StatusNotFound)
}

func TestALinkNeverReplacesADrawing(t *testing.T) {
	a := start(t)
	a.choose()
	w := a.want(a.do("PUT", "/api/drawings/Plan.kladodraw", content, "If-None-Match", "*"), 204)
	// Not even when the request names the right version.
	got := a.do("PUT", "/api/storages/folder/drawings/Plan.kladodraw", other, "If-Match", w.Header().Get("ETag"))
	if got.Code < 400 {
		t.Errorf("status = %d", got.Code)
	}
	if now := a.do("GET", "/api/drawings/Plan.kladodraw", "").Body.String(); now != content {
		t.Error("the drawing was replaced")
	}
}

func TestLinksExplainWhyAStorageCannotBeUsed(t *testing.T) {
	a := startWithGoogle(t)
	a.wantCode(http.StatusConflict, "no-folder", "GET", "/api/storages/folder/drawings")
	a.choose()
	const list = "/api/storages/drive/drawings"
	for _, method := range []string{"GET", "PUT"} {
		a.wantCode(http.StatusConflict, "sign-in", method, list+"/Plan.kladodraw")
	}
	a.wantCode(http.StatusConflict, "sign-in", "GET", list)

	a.connect()
	a.want(a.do("PUT", list+"/Plan.kladodraw", content), 204)
	a.google.Revoke()
	if w := a.do("GET", list, ""); !strings.Contains(w.Body.String(), `"sign-in"`) {
		t.Errorf("a sign-in that Google ended: %d %s", w.Code, w.Body)
	}
	// There is a copy on this computer, but it must not hide the sign-in.
	if w := a.do("GET", list+"/Plan.kladodraw", ""); !strings.Contains(w.Body.String(), `"sign-in"`) {
		t.Errorf("a drawing after the sign-in ended: %d %s", w.Code, w.Body)
	}
	a.want(a.do("GET", "/api/storages/folder/drawings", ""), 200)
}

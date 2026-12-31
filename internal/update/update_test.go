package update

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func answer(t *testing.T, status int, body string) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") != "kladodraw" || r.URL.RawQuery != "" {
			t.Error("the request says more than needed")
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	before := address
	address = server.URL
	t.Cleanup(func() { server.Close(); address = before })
}

func TestNewer(t *testing.T) {
	for _, c := range []struct {
		latest, current string
		want            bool
	}{
		{"v1.2.3", "1.2.3", false}, {"v1.2.4", "1.2.3", true}, {"v1.10.0", "1.9.9", true}, {"v1.2.3", "2.0.0", false},
		{"v1.0.0", "1.0.0-rc.1", true}, {"v1.0.0", "", false}, {"v1.0.0", "dev", false},
	} {
		if got := newer(c.latest, c.current); got != c.want {
			t.Errorf("newer(%q, %q) = %v", c.latest, c.current, got)
		}
	}
}

func TestCheck(t *testing.T) {
	answer(t, 200, `{"tag_name":"v9.0.0","html_url":"https://example.com/elsewhere"}`)
	got, err := Check(t.Context())
	if err != nil || got.Latest != "v9.0.0" || got.Link != page+"v9.0.0" {
		t.Errorf("%+v, %v", got, err)
	}
}

func TestCheckWithoutARelease(t *testing.T) {
	answer(t, 404, `{}`)
	if got, err := Check(t.Context()); err != nil || got != (Result{}) {
		t.Errorf("%+v, %v", got, err)
	}
}

func TestCheckWithoutAUsableAnswer(t *testing.T) {
	for _, body := range []string{"", "<html>", `{"tag_name":"../../evil"}`, `{}`} {
		answer(t, 200, body)
		if _, err := Check(t.Context()); !errors.Is(err, ErrUnreachable) {
			t.Errorf("%q: %v", body, err)
		}
	}
	answer(t, 403, `{"tag_name":"v9.0.0"}`)
	if _, err := Check(t.Context()); !errors.Is(err, ErrUnreachable) {
		t.Error("a refusal counts as an answer")
	}
}

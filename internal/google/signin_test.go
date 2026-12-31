package google_test

import (
	"context"
	"errors"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/google/fake"
)

func TestTheLinkAsksForFilesOfTheAppOnly(t *testing.T) {
	links := map[string]bool{}
	for _, pick := range []bool{false, true} {
		signIn, link := google.NewSignIn("http://127.0.0.1:8099/google/callback", pick, "first@example.com")
		parsed, err := url.Parse(link)
		if err != nil {
			t.Fatal(err)
		}
		query := parsed.Query()
		if query.Get("scope") != "https://www.googleapis.com/auth/drive.file" {
			t.Errorf("scope = %s", query.Get("scope"))
		}
		if query.Get("code_challenge_method") != "S256" || len(query.Get("code_challenge")) != 43 {
			t.Error("the link has no PKCE challenge")
		}
		if query.Get("state") != signIn.State || len(signIn.State) < 26 {
			t.Error("the state is missing or short")
		}
		if query.Has("client_secret") {
			t.Error("the link holds the client secret")
		}
		if query.Has("trigger_onepick") != pick {
			t.Errorf("picker = %v, want %v", !pick, pick)
		}
		links[query.Get("state")], links[query.Get("code_challenge")] = true, true
	}
	if len(links) != 4 {
		t.Error("two sign-ins share a secret")
	}
}

func TestErrorsSayNothingPrivate(t *testing.T) {
	g := fake.New()
	server := httptest.NewServer(g)
	defer server.Close()
	google.UseServer(server.URL)
	signIn, _ := google.NewSignIn("http://127.0.0.1:1/google/callback", false, "")
	_, err := signIn.Exchange(context.Background(), "PRIVATE-CODE")
	if !errors.Is(err, google.ErrSignIn) {
		t.Fatalf("err = %v", err)
	}
	g.Fail("/token", 500, "backendError")
	_, failed := signIn.Exchange(context.Background(), "PRIVATE-CODE")
	server.Close()
	_, offline := signIn.Exchange(context.Background(), "PRIVATE-CODE")
	if !errors.Is(offline, google.ErrOffline) {
		t.Errorf("offline = %v", offline)
	}
	for _, err := range []error{err, failed, offline} {
		if err == nil || strings.Contains(err.Error(), "PRIVATE") || strings.Contains(err.Error(), "SECRET") ||
			strings.Contains(err.Error(), "test-secret") || strings.Contains(err.Error(), "127.0.0.1") {
			t.Errorf("err = %v", err)
		}
	}
}

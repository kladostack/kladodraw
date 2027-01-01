package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func (a *app) waiting(wait time.Duration) <-chan struct{} {
	a.Helper()
	before := reloadTime
	reloadTime = wait
	ctx, cancel := context.WithCancel(context.Background())
	done, ended := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(ended)
		a.server.WaitUntilClosed(ctx)
		if ctx.Err() == nil {
			close(done)
		}
	}()
	a.Cleanup(func() { cancel(); <-ended; reloadTime = before })
	return done
}

func (a *app) staysOpen(done <-chan struct{}, when string) {
	a.Helper()
	select {
	case <-done:
		a.Fatalf("the app stops %s", when)
	case <-time.After(200 * time.Millisecond):
	}
}

func (a *app) stops(done <-chan struct{}) {
	a.Helper()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		a.Fatal("the app does not stop")
	}
}

func TestTheAppStopsAfterTheLastPage(t *testing.T) {
	a := start(t)
	done := a.waiting(50 * time.Millisecond)
	a.staysOpen(done, "before a page was opened")
	a.want(a.do("PUT", "/api/tabs/a", ""), 204)
	a.want(a.do("PUT", "/api/tabs/b", ""), 204)
	a.want(a.do("DELETE", "/api/tabs/a", ""), 204)
	a.staysOpen(done, "with a page that is open")
	a.want(a.do("DELETE", "/api/tabs/b", ""), 204)
	a.stops(done)
}

func TestAReloadDoesNotStopTheApp(t *testing.T) {
	a := start(t)
	done := a.waiting(150 * time.Millisecond)
	a.want(a.do("PUT", "/api/tabs/a", ""), 204)
	a.want(a.do("DELETE", "/api/tabs/a", ""), 204)
	a.want(a.do("PUT", "/api/tabs/b", ""), 204)
	a.staysOpen(done, "after a reload")
}

func TestAnotherStartOpensAPageOfThisOne(t *testing.T) {
	a := start(t)
	opened := 0
	openTab := func(headers ...string) *httptest.ResponseRecorder {
		return a.do("POST", "/open", "", append([]string{"Authorization", ""}, headers...)...)
	}
	a.want(openTab("X-Kladodraw", "open"), 404) // a container has no browser
	a.server.OnOpen("open", func() error { opened++; return nil })
	a.want(openTab(), 404)
	a.want(openTab("X-Kladodraw", "open", "Origin", "http://example.com"), 403)
	a.want(openTab("X-Kladodraw", "open", "Host", "drawings.example.com"), 403)
	if opened != 0 {
		t.Fatal("a website can open the browser")
	}

	done := a.waiting(100 * time.Millisecond)
	a.want(a.do("PUT", "/api/tabs/a", ""), 204)
	a.want(a.do("DELETE", "/api/tabs/a", ""), 204)
	if body := a.want(openTab("X-Kladodraw", "open"), 204).Body.String(); body != "" || opened != 1 {
		t.Errorf("opened %d times, and the answer says %q", opened, body)
	}
	a.staysOpen(done, "while the browser loads the page")
}

func TestOnlyACopyOfTheAppCountsAsRunning(t *testing.T) {
	a := start(t)
	a.server.OnOpen("one", func() error { return nil })
	portOf := func(handler http.Handler) int {
		server := httptest.NewServer(handler)
		t.Cleanup(server.Close)
		return server.Listener.Addr().(*net.TCPAddr).Port
	}
	port := portOf(a.handler)
	a.server.hosts["127.0.0.1:"+strconv.Itoa(port)] = true
	if !ShowRunning(a.server.config, port, "one") {
		t.Error("the running copy was not found")
	}
	if ShowRunning(a.server.config, portOf(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })), "one") {
		t.Error("another program counts as the app")
	}
	if ShowRunning(a.server.config, 1, "one") {
		t.Error("a closed port counts as the app")
	}
}

func TestAnotherBuildTakesOver(t *testing.T) {
	a := start(t)
	a.server.OnOpen("one", func() error { t.Error("the old build opens a page"); return nil })
	done := a.waiting(time.Minute)
	a.want(a.do("PUT", "/api/tabs/a", ""), 204)
	a.want(a.do("POST", "/open", "", "X-Kladodraw", "two"), 409)
	a.staysOpen(done, "for a program that cannot write the settings")
	if a.do("GET", "/api/state", "").Header().Get("X-Replaced") != "" {
		t.Error("the page is told to leave too early")
	}

	if err := a.server.config.AskToReplace(8099, "two"); err != nil {
		t.Fatal(err)
	}
	a.want(a.do("POST", "/open", "", "X-Kladodraw", "two"), 202)
	a.staysOpen(done, "before the page has saved")
	if a.do("GET", "/api/state", "").Header().Get("X-Replaced") == "" {
		t.Error("the page is not told to save")
	}
	a.want(a.do("DELETE", "/api/tabs/a", ""), 204)
	a.stops(done)
}

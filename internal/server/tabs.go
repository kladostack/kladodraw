package server

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
)

// reloadTime is how long a page may be gone before it counts as closed.
var reloadTime = 5 * time.Second

// replaceTime is how long the pages get to save before another build takes over.
// They look for changes every two seconds.
var replaceTime = 5 * time.Second

// tabs knows the open pages of this run. A page that disappears without a message
// stays in it, because browsers also unload pages that the user still wants.
type tabs struct {
	mu   sync.Mutex
	open map[string]bool
	// isUsed is false until the page is there that the browser was asked to open.
	isUsed bool
	// isReplaced is set when another build takes over.
	isReplaced bool
	// changed is closed and replaced with every change.
	changed chan struct{}
}

func (t *tabs) change(edit func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	edit()
	close(t.changed)
	t.changed = make(chan struct{})
}

func (t *tabs) state() (allClosed bool, changed <-chan struct{}) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.isUsed && len(t.open) == 0, t.changed
}

func (t *tabs) replaced() (isReplaced bool, open int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.isReplaced, len(t.open)
}

func (s *Server) addTab(w http.ResponseWriter, r *http.Request) {
	s.tabs.change(func() { s.tabs.open[r.PathValue("id")], s.tabs.isUsed = true, true })
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) removeTab(w http.ResponseWriter, r *http.Request) {
	s.tabs.change(func() { delete(s.tabs.open, r.PathValue("id")) })
	w.WriteHeader(http.StatusNoContent)
}

// WaitUntilClosed returns when the last page was closed and Google Drive has the
// latest changes, or cannot get them now. They are on the disk in any case.
func (s *Server) WaitUntilClosed(ctx context.Context) {
	for ctx.Err() == nil {
		allClosed, changed := s.tabs.state()
		if isReplaced, _ := s.tabs.replaced(); isReplaced {
			s.waitForPages(ctx) // the next copy uploads what is left
			return
		}
		var later <-chan time.Time
		if allClosed {
			later = time.After(reloadTime)
		}
		select {
		case <-ctx.Done():
			return
		case <-changed:
			continue
		case <-later:
		}
		s.uploadUnless(ctx, changed)
		select {
		case <-changed: // a page was opened in the meantime
		default:
			return
		}
	}
}

func (s *Server) waitForPages(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, replaceTime)
	defer cancel()
	for {
		_, changed := s.tabs.state()
		if _, open := s.tabs.replaced(); open == 0 {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-changed:
		}
	}
}

func (s *Server) uploadUnless(ctx context.Context, changed <-chan struct{}) {
	now := s.connected()
	if now == nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, lastUpload)
	defer cancel()
	go func() {
		select {
		case <-changed:
			cancel()
		case <-ctx.Done():
		}
	}()
	now.store.Flush(ctx)
}

const (
	openPath   = "/open"
	openHeader = "X-Kladodraw"
	// replacedHeader tells the pages to save and to make room for another copy.
	replacedHeader = "X-Replaced"
)

// OnOpen lets another start of the same build show this copy instead of a second
// one. Another build takes over, so that an update does not open the old version.
func (s *Server) OnOpen(build string, openPage func() error) { s.build, s.openPage = build, openPage }

// openTab has no session token, because the other start does not know it. It tells
// nothing, and can only open the browser. Websites cannot send the header. To
// stop this copy, the other one must also be able to write the settings.
func (s *Server) openTab(w http.ResponseWriter, r *http.Request) {
	build := r.Header.Get(openHeader)
	if s.openPage == nil || build == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set(openHeader, "answer")
	if build != s.build {
		if s.config.Next() != build {
			fail(w, http.StatusConflict, "other-build", "Another version of Kladodraw is running.")
			return
		}
		s.tabs.change(func() { s.tabs.isReplaced = true })
		w.WriteHeader(http.StatusAccepted)
		return
	}
	// The app must not stop while the browser still loads the page.
	s.tabs.change(func() { s.tabs.isUsed = len(s.tabs.open) > 0 })
	if err := s.openPage(); err != nil {
		fail(w, http.StatusInternalServerError, "browser", "The browser could not be opened.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ShowRunning asks the copy of the app on this port to open the browser. Another
// build is asked to stop instead, and gone when this returns. It returns false
// when the caller has to start normally.
func ShowRunning(settings *config.Dir, port int, build string) bool {
	switch askRunning(port, build) {
	case http.StatusNoContent:
		return true
	case http.StatusConflict:
		if settings.AskToReplace(port, build) != nil || askRunning(port, build) != http.StatusAccepted {
			return false
		}
		for end := time.Now().Add(replaceTime + 10*time.Second); settings.Running() == port && time.Now().Before(end); {
			time.Sleep(50 * time.Millisecond)
		}
	}
	return false
}

// askRunning returns 0 when no copy of the app answers.
func askRunning(port int, build string) int {
	request, err := http.NewRequest(http.MethodPost, fmt.Sprintf("http://127.0.0.1:%d%s", port, openPath), nil)
	if err != nil {
		return 0
	}
	request.Header.Set(openHeader, build)
	client := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	response, err := client.Do(request)
	if err != nil {
		return 0
	}
	_ = response.Body.Close()
	if response.Header.Get(openHeader) == "" {
		return 0
	}
	return response.StatusCode
}

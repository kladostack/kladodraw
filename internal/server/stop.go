package server

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync"
	"time"
)

// spareTime is how long a connection without a request is kept while stopping.
const spareTime = 300 * time.Millisecond

// HTTP is a server that stops quickly. Browsers open spare connections, and the
// standard shutdown waits five seconds for a request on each of them.
type HTTP struct {
	http.Server
	mu    sync.Mutex
	spare map[net.Conn]bool
}

func NewHTTP(handler http.Handler) *HTTP {
	h := &HTTP{spare: map[net.Conn]bool{}}
	h.Handler, h.ReadHeaderTimeout = handler, 10*time.Second
	h.ConnState = func(conn net.Conn, state http.ConnState) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if state == http.StateNew {
			h.spare[conn] = true
		} else {
			delete(h.spare, conn)
		}
	}
	return h
}

// Stop lets running requests finish, such as a save.
func (h *HTTP) Stop(limit time.Duration) error {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	timer := time.AfterFunc(spareTime, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		for conn := range h.spare {
			_ = conn.Close()
		}
	})
	defer timer.Stop()
	if err := h.Shutdown(ctx); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return nil
}

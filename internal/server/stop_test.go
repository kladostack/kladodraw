package server

import (
	"io"
	"net"
	"net/http"
	"testing"
	"time"
)

func TestStoppingWaitsForASaveAndNotForASpareConnection(t *testing.T) {
	started, finish := make(chan struct{}), make(chan struct{})
	h := NewHTTP(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(started)
		<-finish
		_, _ = io.WriteString(w, "saved")
	}))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = h.Serve(listener) }()
	address := listener.Addr().String()
	spare, err := net.Dial("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	defer spare.Close()

	answer := make(chan string, 1)
	go func() {
		response, err := http.Get("http://" + address)
		if err != nil {
			answer <- err.Error()
			return
		}
		defer response.Body.Close()
		body, _ := io.ReadAll(response.Body)
		answer <- string(body)
	}()
	<-started

	stopped := make(chan error, 1)
	go func() { stopped <- h.Stop(10 * time.Second) }()
	select {
	case <-stopped:
		t.Fatal("it does not wait for the save")
	case <-time.After(2 * spareTime):
	}
	close(finish)
	if got := <-answer; got != "saved" {
		t.Errorf("the save was cut off: %s", got)
	}
	select {
	case err := <-stopped:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(2 * time.Second):
		t.Error("it waits for the spare connection")
	}
}

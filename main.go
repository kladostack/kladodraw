// Kladodraw is a local-first drawing app. It serves its page on this machine and
// opens the browser.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/platform"
	"github.com/kladostack/kladodraw/internal/server"
	"github.com/kladostack/kladodraw/web"
)

func main() {
	port := flag.Int("port", 0, "port to listen on, or 0 to use any free one")
	noBrowser := flag.Bool("no-browser", false, "print the start link without opening the browser")
	flag.Parse()
	if err := run(*port, !*noBrowser); err != nil {
		fmt.Fprintln(os.Stderr, "kladodraw:", err)
		os.Exit(1)
	}
}

func run(port int, openBrowser bool) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	path, err := platform.ConfigDir()
	if err != nil {
		return err
	}
	settings, err := config.Open(path)
	if err != nil {
		return err
	}
	defer settings.Close()

	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		return err
	}
	address := listener.Addr().(*net.TCPAddr)
	app := server.New(web.Files(), settings, strconv.Itoa(address.Port))
	defer app.Close()

	httpServer := &http.Server{Handler: app.Handler(), ReadHeaderTimeout: 10 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- httpServer.Serve(listener) }()

	// The part after # stays in the browser and is not sent in any request.
	link := fmt.Sprintf("http://%s/#token=%s", address, app.Token())
	fmt.Println("Kladodraw is running. Press Ctrl+C to stop it.")
	fmt.Println("Open this link if the browser does not open:")
	fmt.Println(link)
	if openBrowser {
		if err := platform.OpenBrowser(link); err != nil {
			fmt.Println("The browser could not be opened.")
		}
	}

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	// Let a running save finish.
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdown); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return nil
}

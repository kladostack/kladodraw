// Kladodraw is a local-first drawing app. It serves its page on this machine and
// opens the browser.
package main

import (
	"cmp"
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/platform"
	"github.com/kladostack/kladodraw/internal/server"
	"github.com/kladostack/kladodraw/internal/update"
	"github.com/kladostack/kladodraw/web"
)

func main() {
	var o options
	flag.IntVar(&o.port, "port", 0, "port to listen on, or 0 to use any free one")
	flag.BoolVar(&o.noBrowser, "no-browser", false, "print the start link without opening the browser")
	flag.StringVar(&o.listen, "listen", loopback, "address to listen on, for a container only")
	flag.StringVar(&o.publicURL, "public-url", "", "address to open, when a container publishes another port,\nsuch as http://127.0.0.1:9000")
	flag.StringVar(&o.tokenFile, "google-token-file", "", "keep the Google sign-in in this file, which is not encrypted,\ninstead of the system keychain")
	showVersion := flag.Bool("version", false, "print the version")
	flag.Parse()
	if *showVersion {
		fmt.Println("kladodraw", cmp.Or(update.Version, "development build"))
		return
	}
	if err := run(o); err != nil {
		fmt.Fprintln(os.Stderr, "kladodraw:", err)
		os.Exit(1)
	}
}

const loopback = "127.0.0.1"

type options struct {
	port      int
	listen    string
	publicURL string
	tokenFile string
	noBrowser bool
}

// publicPort returns the port of the address that the user opens. Only this
// machine is supported, because there are no user accounts and no HTTPS.
func publicPort(address string) (string, error) {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Scheme != "http" || (parsed.Hostname() != loopback && parsed.Hostname() != "localhost") ||
		strings.Trim(parsed.Path, "/") != "" || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.User != nil {
		return "", errors.New("--public-url must be http://127.0.0.1 or http://localhost, with a port")
	}
	return cmp.Or(parsed.Port(), "80"), nil
}

func run(o options) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var ports []string
	if o.publicURL != "" {
		port, err := publicPort(o.publicURL)
		if err != nil {
			return err
		}
		ports = append(ports, port)
	}
	if o.tokenFile != "" {
		if err := google.UseTokenFile(o.tokenFile); err != nil {
			fmt.Fprintln(os.Stderr, "The sign-in file for Google Drive cannot be used:", err)
			fmt.Fprintln(os.Stderr, "A sign-in to Google Drive lasts until Kladodraw stops.")
		}
	}

	path, err := platform.ConfigDir()
	if err != nil {
		return err
	}
	settings, err := config.Open(path)
	if err != nil {
		return err
	}
	defer settings.Close()

	listener, err := net.Listen("tcp", net.JoinHostPort(o.listen, strconv.Itoa(o.port)))
	if err != nil {
		return err
	}
	ports = append(ports, strconv.Itoa(listener.Addr().(*net.TCPAddr).Port))
	app := server.New(web.Files(), settings, ports...)
	defer app.Close()

	httpServer := &http.Server{Handler: app.Handler(), ReadHeaderTimeout: 10 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- httpServer.Serve(listener) }()

	// The part after # stays in the browser and is not sent in any request.
	link := fmt.Sprintf("http://%s/#token=%s", net.JoinHostPort(loopback, ports[0]), app.Token())
	fmt.Println("Kladodraw is running. Press Ctrl+C to stop it.")
	fmt.Println("Open this link if the browser does not open:")
	fmt.Println(link)
	if !o.noBrowser {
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

// Kladodraw is a local-first drawing app. It serves its page on this machine and
// opens the browser.
package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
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
	flag.StringVar(&o.sessionFile, "session-token-file", "", "keep the token of the start link in this file, which is not encrypted,\nso that the link stays the same after a restart")
	addIcon := flag.Bool("add-app-icon", false, "add Kladodraw to the app menu, on Linux")
	removeIcon := flag.Bool("remove-app-icon", false, "remove Kladodraw from the app menu")
	showVersion := flag.Bool("version", false, "print the version")
	flag.Parse()
	if *showVersion {
		fmt.Println("kladodraw", cmp.Or(update.Version, "development build"))
		return
	}
	var err error
	switch {
	case *addIcon:
		err = addAppIcon()
	case *removeIcon:
		err = platform.RemoveAppIcon()
	default:
		err = run(o)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "kladodraw:", err)
		os.Exit(1)
	}
}

func addAppIcon() error {
	logo, err := fs.ReadFile(web.Files(), "logo.svg")
	if err != nil {
		return errors.New("the page is not built yet")
	}
	if err := platform.AddAppIcon(logo); err != nil {
		return err
	}
	fmt.Println("Kladodraw is in your app menu now.")
	return nil
}

const loopback = "127.0.0.1"

type options struct {
	port        int
	listen      string
	publicURL   string
	tokenFile   string
	sessionFile string
	noBrowser   bool
}

// plain is a start without flags, such as from the app icon.
var plain = options{listen: loopback}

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
	build := buildID()
	if running := settings.Running(); o == plain && running != 0 && server.ShowRunning(settings, running, build) {
		fmt.Println("Kladodraw is already running. It opens a new tab.")
		return nil
	}

	token := server.NewToken()
	if o.sessionFile != "" {
		saved, err := server.TokenFile(o.sessionFile)
		if err != nil {
			fmt.Fprintln(os.Stderr, "The file for the session token cannot be used:", err)
			fmt.Fprintln(os.Stderr, "The start link changes with the next start.")
		} else {
			token = saved
		}
	}

	listener, err := net.Listen("tcp", net.JoinHostPort(o.listen, strconv.Itoa(o.port)))
	if err != nil {
		return err
	}
	port := listener.Addr().(*net.TCPAddr).Port
	ports = append(ports, strconv.Itoa(port))
	// Runs after the app is closed, so that the next copy finds everything free.
	defer settings.RemoveRunning(port)
	app := server.New(web.Files(), settings, token, ports...)
	defer app.Close()

	// The part after # stays in the browser and is not sent in any request.
	link := fmt.Sprintf("http://%s/#token=%s", net.JoinHostPort(loopback, ports[0]), token)
	openPage := func() error { return platform.OpenBrowser(link) }
	if !o.noBrowser {
		app.OnOpen(build, openPage)
	}
	httpServer := &http.Server{Handler: app.Handler(), ReadHeaderTimeout: 10 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- httpServer.Serve(listener) }()

	opened := false
	if !o.noBrowser {
		if err := openPage(); err != nil {
			fmt.Println("The browser could not be opened.")
		} else {
			opened = true
		}
	}
	closed := make(chan struct{})
	if opened {
		// Without this file, the next start is only a second copy.
		_ = settings.SaveRunning(port)
		go func() {
			app.WaitUntilClosed(ctx)
			close(closed)
		}()
		fmt.Println("Kladodraw is running. It stops when you close its last tab, or press Ctrl+C.")
	} else {
		fmt.Println("Kladodraw is running. Press Ctrl+C to stop it.")
	}
	// The app icon sends this output to the log of the system, which must not get
	// the token.
	if !opened || isTerminal(os.Stdout) {
		fmt.Println("Open this link if the browser does not open:")
		fmt.Println(link)
	}

	select {
	case err := <-failed:
		return err
	case <-closed:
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

// buildID tells two builds apart, also without a release number.
func buildID() string {
	path, err := os.Executable()
	if err != nil {
		return "unknown"
	}
	file, err := os.Open(path)
	if err != nil {
		return "unknown"
	}
	defer file.Close()
	sum := sha256.New()
	if _, err := io.Copy(sum, file); err != nil {
		return "unknown"
	}
	return hex.EncodeToString(sum.Sum(nil))
}

func isTerminal(file *os.File) bool {
	info, err := file.Stat()
	return err == nil && info.Mode()&os.ModeCharDevice != 0
}

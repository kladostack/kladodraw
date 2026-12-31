// Command server runs the fake Google for the end-to-end tests. They change it
// with POST /control/<action>, and the values in a JSON list.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"

	"github.com/kladostack/kladodraw/internal/google/fake"
)

func main() {
	google := fake.New()
	actions := map[string]func(v []string) any{
		"account": func(v []string) any { google.SetAccount(v[0]); return nil },
		"denied":  func(v []string) any { google.SetDenied(v[0] == "true"); return nil },
		"offline": func(v []string) any { google.SetOffline(v[0] == "true"); return nil },
		"pick":    func(v []string) any { google.Pick(v...); return nil },
		"revoke":  func([]string) any { google.Revoke(); return nil },
		"put":     func(v []string) any { return google.Put(v[0], v[1], v[2]) },
		"share":   func(v []string) any { google.Share(v[0], v[1], v[2] == "true"); return nil },
		"trash":   func(v []string) any { google.Trash(v[0], v[1] == "true"); return nil },
		"save":    func(v []string) any { google.Save(v[0], v[1]); return nil },
		"content": func(v []string) any { return google.Content(v[0]) },
		"find":    func(v []string) any { return google.Find(v[0]) },
	}
	address := "127.0.0.1:0"
	if len(os.Args) > 1 {
		address = os.Args[1]
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("http://" + listener.Addr().String())
	_ = http.Serve(listener, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		action := actions[strings.TrimPrefix(r.URL.Path, "/control/")]
		if action == nil {
			google.ServeHTTP(w, r)
			return
		}
		var values []string
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &values)
		_ = json.NewEncoder(w).Encode(action(values))
	}))
}

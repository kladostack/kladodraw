// Package fake is a small Google for tests. It has accounts, sign-ins, and a
// Drive that follows the rules of the drive.file scope.
package fake

import (
	"crypto/md5"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

type version struct {
	id   string
	data []byte
	keep bool
}

type file struct {
	id, name, owner string
	folder, trashed bool
	parents         []string
	modified        time.Time
	versions        []version
	readers         map[string]bool // shared with, and true when they may edit
	opened          map[string]bool // accounts that opened it with the app
}

type visit struct{ account, challenge, redirect string }

type Google struct {
	mu      sync.Mutex
	next    int
	files   map[string]*file
	codes   map[string]visit
	access  map[string]string
	refresh map[string]string

	// Account signs in at the next visit, and picks these files.
	account string
	picks   []string
	denied  bool
	offline bool
	// failures answer the next calls whose "METHOD path" contains the key.
	failures map[string]failure
	calls    []string
	// before runs once, right before the content of a file is replaced.
	before func()
	// lose drops the answer of the next upload that worked.
	lose bool
	// strict refuses old versions that are not kept forever.
	strict bool
}

type failure struct {
	status int
	reason string
}

func New() *Google {
	return &Google{
		files: map[string]*file{}, codes: map[string]visit{},
		access: map[string]string{}, refresh: map[string]string{}, failures: map[string]failure{},
		account: "first",
	}
}

func (g *Google) id(kind string) string {
	g.next++
	return fmt.Sprintf("%s-%d", kind, g.next)
}

func (g *Google) locked(work func()) {
	g.mu.Lock()
	defer g.mu.Unlock()
	work()
}

func (g *Google) SetAccount(account string) { g.locked(func() { g.account = account }) }
func (g *Google) SetDenied(denied bool)     { g.locked(func() { g.denied = denied }) }
func (g *Google) SetOffline(offline bool)   { g.locked(func() { g.offline = offline }) }
func (g *Google) Pick(ids ...string)        { g.locked(func() { g.picks = ids }) }
func (g *Google) LoseAnswer()               { g.locked(func() { g.lose = true }) }
func (g *Google) KeepOnlyMarked()           { g.locked(func() { g.strict = true }) }
func (g *Google) BeforeUpload(run func())   { g.locked(func() { g.before = run }) }

func (g *Google) Fail(call string, status int, reason string) {
	g.locked(func() { g.failures[call] = failure{status, reason} })
}
func (g *Google) Heal() { g.locked(func() { clear(g.failures) }) }

// Revoke ends every sign-in.
func (g *Google) Revoke() { g.locked(func() { clear(g.access); clear(g.refresh) }) }

// Expire ends the short access only. The app can renew it.
func (g *Google) Expire() { g.locked(func() { clear(g.access) }) }

// Calls returns what the app asked for since the last time.
func (g *Google) Calls() (calls []string) {
	g.locked(func() { calls, g.calls = g.calls, nil })
	return calls
}

// Put adds a file of an account, as if it was uploaded on the website.
func (g *Google) Put(owner, name, content string) (id string) {
	g.locked(func() {
		id = g.id("file")
		g.files[id] = &file{
			id: id, name: name, owner: owner, modified: time.Now(),
			versions: []version{{id: g.id("rev"), data: []byte(content)}},
			readers:  map[string]bool{}, opened: map[string]bool{},
		}
	})
	return id
}

func (g *Google) Share(id, account string, canEdit bool) {
	g.locked(func() { g.files[id].readers[account] = canEdit })
}
func (g *Google) Unshare(id, account string) {
	g.locked(func() { delete(g.files[id].readers, account) })
}
func (g *Google) Trash(id string, trashed bool) { g.locked(func() { g.files[id].trashed = trashed }) }
func (g *Google) Rename(id, name string)        { g.locked(func() { g.files[id].name = name }) }

// Save changes the content, as another person would.
func (g *Google) Save(id, content string) { g.locked(func() { g.save(g.files[id], []byte(content)) }) }

func (g *Google) save(f *file, data []byte) {
	f.versions = append(f.versions, version{id: g.id("rev"), data: data})
	f.modified = time.Now()
}

func (g *Google) Content(id string) (content string) {
	g.locked(func() {
		if f := g.files[id]; f != nil {
			content = string(f.versions[len(f.versions)-1].data)
		}
	})
	return content
}

func (g *Google) Versions(id string) (count int) {
	g.locked(func() { count = len(g.files[id].versions) })
	return count
}

// Find returns the ID of a file that is not a folder and not in the trash.
func (g *Google) Find(name string) (id string) {
	g.locked(func() {
		for _, f := range g.files {
			if f.name == name && !f.folder && !f.trashed {
				id = f.id
			}
		}
	})
	return id
}

func (g *Google) Count() (count int) {
	g.locked(func() {
		for _, f := range g.files {
			if !f.folder && !f.trashed {
				count++
			}
		}
	})
	return count
}

func fail(w http.ResponseWriter, status int, reason string) {
	w.WriteHeader(status)
	// The message names a file on purpose. The app must not pass it on.
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{
		"message": "File not found: SECRET-NAME", "errors": []map[string]string{{"reason": reason}},
	}})
}

func (g *Google) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	before := g.before
	isUpload := r.Method == http.MethodPatch && strings.HasPrefix(r.URL.Path, "/upload/")
	if isUpload {
		g.before = nil
	}
	g.mu.Unlock()
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return
	}
	if isUpload && before != nil {
		before()
	}

	g.mu.Lock()
	defer g.mu.Unlock()
	if g.offline && r.URL.Path != "/auth" {
		panic(http.ErrAbortHandler)
	}
	call := r.Method + " " + r.URL.Path
	g.calls = append(g.calls, call)
	for part, f := range g.failures {
		if strings.Contains(call, part) {
			fail(w, f.status, f.reason)
			return
		}
	}
	switch {
	case r.URL.Path == "/auth":
		g.authorize(w, r)
	case r.URL.Path == "/token":
		g.token(w, body)
	default:
		account := g.access[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
		if account == "" {
			fail(w, 401, "authError")
			return
		}
		g.drive(w, r, account, body)
		if g.lose && r.Method != http.MethodGet && strings.HasPrefix(r.URL.Path, "/upload/") {
			g.lose = false
			panic(http.ErrAbortHandler)
		}
	}
}

func (g *Google) authorize(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	redirect, _ := url.Parse(query.Get("redirect_uri"))
	answer := url.Values{"state": {query.Get("state")}}
	switch {
	case redirect.Hostname() != "127.0.0.1" || query.Get("code_challenge_method") != "S256" ||
		query.Get("scope") != "https://www.googleapis.com/auth/drive.file":
		http.Error(w, "bad request", 400)
		return
	case g.denied:
		answer.Set("error", "access_denied")
	default:
		code := g.id("code")
		g.codes[code] = visit{g.account, query.Get("code_challenge"), query.Get("redirect_uri")}
		answer.Set("code", code)
		if query.Get("trigger_onepick") == "true" {
			for _, id := range g.picks {
				g.files[id].opened[g.account] = true
			}
			answer.Set("picked_file_ids", strings.Join(g.picks, ","))
		}
	}
	redirect.RawQuery = answer.Encode()
	http.Redirect(w, r, redirect.String(), http.StatusFound)
}

func (g *Google) token(w http.ResponseWriter, body []byte) {
	form, _ := url.ParseQuery(string(body))
	invalid := func() {
		w.WriteHeader(400)
		_, _ = io.WriteString(w, `{"error":"invalid_grant","error_description":"SECRET"}`)
	}
	account := ""
	answer := map[string]any{"expires_in": 3600, "scope": "https://www.googleapis.com/auth/drive.file"}
	switch form.Get("grant_type") {
	case "authorization_code":
		visit, ok := g.codes[form.Get("code")]
		delete(g.codes, form.Get("code"))
		sum := sha256.Sum256([]byte(form.Get("code_verifier")))
		if !ok || visit.redirect != form.Get("redirect_uri") || base64.RawURLEncoding.EncodeToString(sum[:]) != visit.challenge {
			invalid()
			return
		}
		account = visit.account
		refresh := g.id("refresh")
		g.refresh[refresh] = account
		answer["refresh_token"] = refresh
	case "refresh_token":
		if account = g.refresh[form.Get("refresh_token")]; account == "" {
			invalid()
			return
		}
	}
	access := g.id("access")
	g.access[access] = account
	answer["access_token"] = access
	_ = json.NewEncoder(w).Encode(answer)
}

func (f *file) head() version { return f.versions[len(f.versions)-1] }

func (f *file) canEdit(account string) bool { return f.owner == account || f.readers[account] }

func (f *file) describe(account string) map[string]any {
	about := map[string]any{
		"id": f.id, "name": f.name, "trashed": f.trashed, "ownedByMe": f.owner == account,
		"modifiedTime": f.modified.UTC().Format(time.RFC3339Nano),
		"capabilities": map[string]bool{"canEdit": f.canEdit(account)},
	}
	if !f.folder {
		sum := sha256.Sum256(f.head().data)
		about["headRevisionId"], about["sha256Checksum"] = f.head().id, hex.EncodeToString(sum[:])
	}
	return about
}

// visible follows drive.file. Being allowed to open a file is not enough, because
// the user has to open it with the app first.
func (g *Google) visible(id, account string) *file {
	f := g.files[id]
	if f == nil || !f.opened[account] {
		return nil
	}
	if _, shared := f.readers[account]; f.owner != account && !shared {
		return nil
	}
	return f
}

func (g *Google) drive(w http.ResponseWriter, r *http.Request, account string, body []byte) {
	path := strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/upload"), "/drive/v3")
	reply := func(value any) { _ = json.NewEncoder(w).Encode(value) }
	switch {
	case path == "/about":
		reply(map[string]any{"user": map[string]string{"permissionId": "id-" + account, "emailAddress": account + "@example.com"}})
		return
	case path == "/files/generateIds":
		ids := []string{}
		for range 40 {
			ids = append(ids, g.id("made"))
		}
		reply(map[string]any{"ids": ids})
		return
	case path == "/files" && r.Method == http.MethodGet:
		folders := strings.Contains(r.URL.Query().Get("q"), "mimeType = ")
		list := []any{}
		for id, f := range g.files {
			// The real Drive leaves out files of other people too.
			if g.visible(id, account) != nil && f.owner == account && !f.trashed && f.folder == folders {
				list = append(list, f.describe(account))
			}
		}
		reply(map[string]any{"files": list})
		return
	case path == "/files":
		f := g.create(r, account, body)
		if f == nil {
			fail(w, 409, "fileIdInUse")
			return
		}
		for _, parent := range f.parents {
			if p := g.visible(parent, account); p == nil || p.trashed {
				delete(g.files, f.id)
				fail(w, 404, "notFound")
				return
			}
		}
		reply(f.describe(account))
		return
	}
	parts := strings.Split(strings.TrimPrefix(path, "/files/"), "/")
	f := g.visible(parts[0], account)
	if f == nil {
		fail(w, 404, "notFound")
		return
	}
	if len(parts) > 1 {
		g.revisions(w, r, f, parts[2:], body)
		return
	}
	if r.Method == http.MethodGet {
		if r.URL.Query().Get("alt") == "media" {
			_, _ = w.Write(f.head().data)
			return
		}
		reply(f.describe(account))
		return
	}
	if !f.canEdit(account) {
		fail(w, 403, "insufficientFilePermissions")
		return
	}
	if strings.HasPrefix(r.URL.Path, "/upload") {
		g.save(f, body)
	} else {
		var change struct {
			Name    string
			Trashed *bool
		}
		_ = json.Unmarshal(body, &change)
		if change.Name != "" {
			f.name = change.Name
		}
		if change.Trashed != nil {
			f.trashed = *change.Trashed
		}
	}
	reply(f.describe(account))
}

func (g *Google) create(r *http.Request, account string, body []byte) *file {
	metadata, content := body, []byte(nil)
	if _, params, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err == nil && params["boundary"] != "" {
		reader := multipart.NewReader(strings.NewReader(string(body)), params["boundary"])
		first, _ := reader.NextPart()
		metadata, _ = io.ReadAll(first)
		second, _ := reader.NextPart()
		content, _ = io.ReadAll(second)
	}
	var about struct {
		ID, Name, MimeType string
		Parents            []string
	}
	_ = json.Unmarshal(metadata, &about)
	if about.ID == "" {
		about.ID = g.id("folder")
	}
	if g.files[about.ID] != nil {
		return nil
	}
	f := &file{
		id: about.ID, name: about.Name, owner: account, modified: time.Now(), parents: about.Parents,
		folder:   about.MimeType == "application/vnd.google-apps.folder",
		versions: []version{{id: g.id("rev"), data: content}},
		readers:  map[string]bool{}, opened: map[string]bool{account: true},
	}
	g.files[f.id] = f
	return f
}

func (g *Google) revisions(w http.ResponseWriter, r *http.Request, f *file, rest []string, body []byte) {
	if len(rest) == 0 {
		list := []any{}
		for _, v := range f.versions {
			sum := md5.Sum(v.data)
			list = append(list, map[string]string{"id": v.id, "md5Checksum": hex.EncodeToString(sum[:])})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"revisions": list})
		return
	}
	i := slices.IndexFunc(f.versions, func(v version) bool { return v.id == rest[0] })
	switch {
	case i < 0:
		fail(w, 404, "notFound")
	case r.Method == http.MethodPatch:
		var change struct{ KeepForever bool }
		_ = json.Unmarshal(body, &change)
		f.versions[i].keep = change.KeepForever
		_, _ = io.WriteString(w, "{}")
	case g.strict && !f.versions[i].keep:
		fail(w, 403, "fileNotDownloadable")
	default:
		_, _ = w.Write(f.versions[i].data)
	}
}

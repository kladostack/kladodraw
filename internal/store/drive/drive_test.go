package drive

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/google/fake"
	"github.com/kladostack/kladodraw/internal/store"
	"github.com/zalando/go-keyring"
)

var fast = timing{
	tick: 5 * time.Millisecond, settle: 15 * time.Millisecond, maxSettle: 60 * time.Millisecond,
	check: 25 * time.Millisecond, open: 10 * time.Second, busy: 50 * time.Millisecond,
	list: 0, closing: 500 * time.Millisecond,
}

// byHand never works by itself.
var byHand = timing{tick: time.Hour, open: time.Hour, closing: time.Nanosecond}

type world struct {
	*testing.T
	google *fake.Google
	server *httptest.Server
}

func newWorld(t *testing.T) *world {
	t.Helper()
	keyring.MockInit()
	g := fake.New()
	server := httptest.NewServer(g)
	server.Config.ErrorLog = nil
	google.UseServer(server.URL)
	t.Cleanup(server.Close)
	return &world{t, g, server}
}

// signIn walks through the pages of the fake, as a browser does.
func (w *world) signIn(account string, pick ...string) (google.Token, google.Account) {
	w.Helper()
	w.google.SetAccount(account)
	w.google.Pick(pick...)
	signIn, link := google.NewSignIn("http://127.0.0.1:1/google/callback", len(pick) > 0, "")
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := browser.Get(link)
	if err != nil {
		w.Fatal(err)
	}
	response.Body.Close()
	back, _ := url.Parse(response.Header.Get("Location"))
	if back.Query().Get("state") != signIn.State {
		w.Fatal("wrong state")
	}
	token, err := signIn.Exchange(context.Background(), back.Query().Get("code"))
	if err != nil {
		w.Fatal(err)
	}
	who, err := google.AccountOf(context.Background(), token)
	if err != nil {
		w.Fatal(err)
	}
	return token, who
}

type copyOf struct {
	*Store
	w       *world
	folder  string
	session *google.Session
	timing  timing
}

func (w *world) open(account string, timing timing, pick ...string) *copyOf {
	w.Helper()
	token, who := w.signIn(account, pick...)
	c := &copyOf{w: w, folder: w.TempDir(), session: google.NewSession(who), timing: timing}
	c.session.Use(token)
	c.start()
	w.Cleanup(func() { _ = c.Store.Close() })
	return c
}

func (c *copyOf) start() {
	c.w.Helper()
	root, err := os.OpenRoot(c.folder)
	if err != nil {
		c.w.Fatal(err)
	}
	if c.Store, err = open(root, c.session.Account.ID, google.NewDrive(c.session), c.timing); err != nil {
		c.w.Fatal(err)
	}
}

func (c *copyOf) restart() {
	c.w.Helper()
	if err := c.Close(); err != nil {
		c.w.Fatal(err)
	}
	c.start()
}

func (c *copyOf) add(id string) string {
	c.w.Helper()
	name, err := c.Add(context.Background(), id)
	if err != nil {
		c.w.Fatal(err)
	}
	return name
}

func (c *copyOf) read(name string) (string, store.Revision) {
	c.w.Helper()
	data, revision, err := c.Read(context.Background(), name)
	if err != nil {
		c.w.Fatal(err)
	}
	return string(data), revision
}

func (c *copyOf) write(name, content string, base store.Revision) store.Revision {
	c.w.Helper()
	revision, err := c.Write(context.Background(), name, []byte(content), base)
	if err != nil {
		c.w.Fatal(err)
	}
	return revision
}

func (c *copyOf) newer(name string, known store.Revision) (content, base string, revision store.Revision) {
	c.w.Helper()
	newer, err := c.Newer(context.Background(), name, known)
	if err != nil {
		c.w.Fatal(err)
	}
	return string(newer.Content), string(newer.Base), newer.Revision
}

// sync runs one exchange now.
func (c *copyOf) sync(name string) error {
	c.w.Helper()
	_, id := c.Key(name)
	return c.exchange(context.Background(), id, true)
}

func (w *world) eventually(what string, ok func() bool) {
	w.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if ok() {
			return
		}
	}
	w.Fatal("never happened: " + what)
}

func (w *world) equal(got, want any) {
	w.Helper()
	if got != want {
		w.Fatalf("got %q, want %q", got, want)
	}
}

const plan = "Plan.kladodraw"

func (w *world) shared(content string) string {
	id := w.google.Put("second", plan, content)
	w.google.Share(id, "first", true)
	return id
}

func TestSaveIsUploaded(t *testing.T) {
	w := newWorld(t)
	c := w.open("first", fast)
	ctx := context.Background()
	revision, err := c.Create(ctx, plan, []byte("1"))
	if err != nil {
		t.Fatal(err)
	}
	c.write(plan, "2", revision)
	w.eventually("the upload", func() bool { return w.google.Content(w.google.Find(plan)) == "2" })
	w.eventually("the status", func() bool { return c.Status(plan).State == store.Stored })
	if _, err := c.Create(ctx, "plan.kladodraw", []byte("3")); !errors.Is(err, store.ErrExists) {
		t.Fatal(err)
	}
}

func TestSharedDrawingStaysInTheList(t *testing.T) {
	w := newWorld(t)
	id := w.shared("1")
	c := w.open("first", fast, id)
	w.equal(c.add(id), plan)
	list, err := c.List(context.Background())
	if err != nil || len(list) != 1 || list[0].Name != plan {
		t.Fatal(list, err)
	}
	content, _ := c.read(plan)
	w.equal(content, "1")
	c.restart()
	w.google.SetOffline(true)
	content, _ = c.read(plan)
	w.equal(content, "1")
}

func TestOfflineChangesSurviveARestart(t *testing.T) {
	w := newWorld(t)
	id := w.shared("1")
	c := w.open("first", fast, id)
	c.add(id)
	_, revision := c.read(plan)
	w.eventually("reserved IDs", func() bool { c.mu.Lock(); defer c.mu.Unlock(); return len(c.files.IDs) > 0 })
	w.google.SetOffline(true)
	revision = c.write(plan, "mine", revision)
	if _, err := c.Create(context.Background(), "New.kladodraw", []byte("new")); err != nil {
		t.Fatal(err)
	}
	w.eventually("the offline status", func() bool { return c.Status(plan).State == store.Offline })
	c.restart()
	content, now := c.read(plan)
	w.equal(content, "mine")
	w.equal(now, revision)
	w.equal(c.Waiting(), 2)
	w.google.SetOffline(false)
	w.eventually("the uploads", func() bool {
		return w.google.Content(id) == "mine" && w.google.Content(w.google.Find("New.kladodraw")) == "new" && c.Waiting() == 0
	})
}

func TestBothSidesChanged(t *testing.T) {
	w := newWorld(t)
	id := w.shared("base")
	c := w.open("first", fast, id)
	c.add(id)
	_, revision := c.read(plan)
	w.google.SetOffline(true)
	mine := c.write(plan, "mine", revision)
	w.google.Save(id, "theirs")
	c.restart()
	content, _ := c.read(plan)
	w.equal(content, "mine")
	w.google.SetOffline(false)
	w.eventually("the other version", func() bool { r, _ := c.Revision(context.Background(), plan); return r != mine })
	w.equal(w.google.Content(id), "theirs")

	// A save that did not see the other version is refused.
	if _, err := c.Write(context.Background(), plan, []byte("mine 2"), mine); !errors.Is(err, store.ErrChanged) {
		t.Fatal(err)
	}
	theirs, base, both := c.newer(plan, mine)
	w.equal(theirs, "theirs")
	w.equal(base, "base")

	// So is one from a page that never saw the copy on this computer.
	local, none, known := c.newer(plan, revision)
	w.equal(local, "mine")
	w.equal(none, "")
	w.equal(known, mine)

	c.write(plan, "merged", both)
	w.eventually("the merged version", func() bool { return w.google.Content(id) == "merged" && c.Waiting() == 0 })
}

func TestVersionSavedDuringTheUploadIsFound(t *testing.T) {
	for _, strict := range []bool{false, true} {
		w := newWorld(t)
		id := w.shared("base")
		c := w.open("first", byHand, id)
		c.add(id)
		_, revision := c.read(plan)
		mine := c.write(plan, "mine", revision)
		w.google.BeforeUpload(func() { w.google.Save(id, "theirs") })
		if strict {
			w.google.KeepOnlyMarked()
		}
		if err := c.sync(plan); err != nil {
			t.Fatal(err)
		}
		w.equal(w.google.Content(id), "mine")
		theirs, base, both := c.newer(plan, mine)
		w.equal(theirs, "theirs")
		w.equal(base, "base")
		c.write(plan, "merged", both)
		if err := c.sync(plan); err != nil {
			t.Fatal(err)
		}
		w.equal(w.google.Content(id), "merged")
		w.equal(c.Waiting(), 0)
	}
}

func TestLostAnswerOfAnUpload(t *testing.T) {
	w := newWorld(t)
	id := w.shared("base")
	c := w.open("first", byHand, id)
	c.add(id)
	_, revision := c.read(plan)
	mine := c.write(plan, "mine", revision)
	w.google.BeforeUpload(func() { w.google.Save(id, "theirs") })
	w.google.LoseAnswer()
	if err := c.sync(plan); !errors.Is(err, google.ErrOffline) {
		t.Fatal(err)
	}
	c.restart() // as after a crash
	if err := c.sync(plan); err != nil {
		t.Fatal(err)
	}
	theirs, base, _ := c.newer(plan, mine)
	w.equal(theirs, "theirs")
	w.equal(base, "base")
	w.equal(w.google.Versions(id), 3) // not uploaded twice
}

func TestLostAnswerOfACreate(t *testing.T) {
	w := newWorld(t)
	c := w.open("first", byHand)
	revision, err := c.Create(context.Background(), plan, []byte("1"))
	if err != nil {
		t.Fatal(err)
	}
	w.google.LoseAnswer()
	if err := c.sync(plan); !errors.Is(err, google.ErrOffline) {
		t.Fatal(err)
	}
	c.write(plan, "2", revision)
	for range 2 {
		if err := c.sync(plan); err != nil {
			t.Fatal(err)
		}
	}
	w.equal(w.google.Count(), 1)
	w.equal(w.google.Content(w.google.Find(plan)), "2")
	w.equal(c.Waiting(), 0)
}

func TestLostRevision(t *testing.T) {
	sum := func(s string) string { return map[string]string{"a": "0cc175b9c0f1b6a831c399e269772661"}[s] }
	ours := google.Revision{ID: "3", MD5: sum("a")}
	one, two := google.Revision{ID: "1", MD5: "x"}, google.Revision{ID: "2", MD5: "y"}
	for name, test := range map[string]struct {
		list []google.Revision
		want found
	}{
		"nothing between":        {[]google.Revision{one, ours}, found{arrived: true}},
		"one between":            {[]google.Revision{one, two, ours}, found{true, "2"}},
		"one after":              {[]google.Revision{one, ours, two}, found{arrived: true}},
		"not arrived":            {[]google.Revision{one, two}, found{}},
		"purged":                 {[]google.Revision{two, ours}, found{arrived: true}},
		"purged, older is equal": {[]google.Revision{ours, two}, found{}},
	} {
		if got := lostRevision(test.list, "1", []byte("a")); got != test.want {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestExpiredSignInKeepsChanges(t *testing.T) {
	w := newWorld(t)
	id := w.shared("1")
	c := w.open("first", fast, id)
	c.add(id)
	_, revision := c.read(plan)
	w.google.Expire() // renewed without the user
	revision = c.write(plan, "2", revision)
	w.eventually("the upload", func() bool { return w.google.Content(id) == "2" })
	w.google.Revoke()
	c.write(plan, "3", revision)
	w.eventually("the sign-in status", func() bool { return c.Status(plan).State == store.SignIn })
	w.equal(w.google.Content(id), "2")
	token, _ := w.signIn("first")
	c.session.Use(token)
	c.Reconnected()
	w.eventually("the upload after it", func() bool { return w.google.Content(id) == "3" })
}

func TestProblemsKeepChanges(t *testing.T) {
	w := newWorld(t)
	id := w.shared("1")
	c := w.open("first", fast, id)
	c.add(id)
	_, revision := c.read(plan)
	w.google.Fail("PATCH /upload/", 403, "storageQuotaExceeded")
	revision = c.write(plan, "2", revision)
	w.eventually("the full status", func() bool { return c.Status(plan).State == store.Full })
	w.google.Heal()
	w.eventually("the upload", func() bool { return w.google.Content(id) == "2" })

	w.google.Share(id, "first", false)
	w.eventually("read only", func() bool { return c.Status(plan).ReadOnly })
	if _, err := c.Write(context.Background(), plan, []byte("3"), revision); !errors.Is(err, store.ErrReadOnly) {
		t.Fatal(err)
	}
	w.google.Unshare(id, "first")
	w.eventually("the end of the access", func() bool {
		_, err := c.Revision(context.Background(), plan)
		return errors.Is(err, store.ErrNotFound)
	})
	list, _ := c.List(context.Background())
	w.equal(len(list), 0)
	w.google.Share(id, "first", true)
	w.eventually("the access again", func() bool { _, err := c.Revision(context.Background(), plan); return err == nil })
}

func TestDrawingThatIsGoneKeepsItsChanges(t *testing.T) {
	w := newWorld(t)
	id := w.shared("1")
	c := w.open("first", fast, id)
	c.add(id)
	_, revision := c.read(plan)
	w.eventually("reserved IDs", func() bool { c.mu.Lock(); defer c.mu.Unlock(); return len(c.files.IDs) > 0 })
	w.google.SetOffline(true)
	c.write(plan, "mine", revision)
	w.google.Trash(id, true)
	w.google.SetOffline(false)
	w.eventually("gone", func() bool { _, err := c.Revision(context.Background(), plan); return err != nil })
	c.restart()
	content, _ := c.read(plan)
	w.equal(content, "mine")
	if _, err := c.Create(context.Background(), "Plan copy.kladodraw", []byte("mine")); err != nil {
		t.Fatal(err)
	}
	w.eventually("the copy", func() bool { return c.Waiting() == 0 })
	list, _ := c.List(context.Background())
	w.equal(len(list), 1)
}

func TestNamesAreUniqueAndStay(t *testing.T) {
	w := newWorld(t)
	first, second := w.shared("1"), w.shared("2")
	odd := w.google.Put("first", `a/b: "c".kladodraw`, "3")
	picture := w.google.Put("first", "Picture.png", "4")
	c := w.open("first", fast, first, second, odd, picture)
	w.equal(c.add(first), plan)
	w.equal(c.add(second), "Plan [2].kladodraw")
	w.equal(c.add(odd), "a-b- -c-.kladodraw")
	if _, err := c.Add(context.Background(), picture); !errors.Is(err, ErrNotDrawing) {
		t.Fatal(err)
	}
	content, _ := c.read("Plan [2].kladodraw")
	w.equal(content, "2")

	// Somebody renames the open drawing. The page still knows it by the old name.
	_, revision := c.read(plan)
	w.google.Rename(first, "Other.kladodraw")
	w.eventually("the new name", func() bool {
		list, _ := c.List(context.Background())
		for _, d := range list {
			if d.Name == "Other.kladodraw" {
				return true
			}
		}
		return false
	})
	c.write(plan, "1b", revision)
	w.eventually("the upload", func() bool { return w.google.Content(first) == "1b" })
	if _, err := c.Create(context.Background(), plan, []byte("x")); !errors.Is(err, store.ErrExists) {
		t.Fatal(err)
	}
	if err := c.Rename(context.Background(), "Other.kladodraw", "Third.kladodraw"); err != nil {
		t.Fatal(err)
	}
	w.eventually("the rename there", func() bool { return w.google.Find("Third.kladodraw") == first })
}

func TestDeleteOnlyWhatIsKnown(t *testing.T) {
	w := newWorld(t)
	id := w.google.Put("first", plan, "1")
	other := w.google.Put("second", "Other.kladodraw", "1")
	w.google.Share(other, "first", true)
	c := w.open("first", byHand, id, other)
	c.add(id)
	c.add(other)
	_, revision := c.read(plan)
	w.google.Save(id, "2")
	if err := c.Delete(context.Background(), plan, revision); !errors.Is(err, store.ErrChanged) {
		t.Fatal(err)
	}
	_, revision = c.read(plan)
	if err := c.Delete(context.Background(), plan, revision); err != nil {
		t.Fatal(err)
	}
	w.equal(w.google.Find(plan), "")
	_, revision = c.read("Other.kladodraw")
	if err := c.Delete(context.Background(), "Other.kladodraw", revision); !errors.Is(err, store.ErrReadOnly) {
		t.Fatal(err)
	}
}

func TestForgetKeepsOnlyChanges(t *testing.T) {
	w := newWorld(t)
	kept, clean := w.shared("1"), w.google.Put("first", "Clean.kladodraw", "clean")
	c := w.open("first", byHand, kept, clean)
	c.add(kept)
	c.add(clean)
	_, revision := c.read(plan)
	c.read("Clean.kladodraw")
	c.write(plan, "mine", revision)
	if err := c.Forget(); err != nil {
		t.Fatal(err)
	}
	c.restart()
	w.equal(len(c.files.Entries), 1)
	content, _ := c.read(plan)
	w.equal(content, "mine")
	left, _ := os.ReadDir(c.folder + "/" + contentFolder)
	w.equal(len(left), 2) // the changes, and what they are based on
}

func TestOneAppAtATimeAndDamagedIndex(t *testing.T) {
	w := newWorld(t)
	c := w.open("first", byHand)
	root, _ := os.OpenRoot(c.folder)
	if _, err := open(root, "x", c.api, byHand); !errors.Is(err, ErrInUse) {
		t.Fatal(err)
	}
	_ = c.Close()
	if err := os.WriteFile(c.folder+"/"+indexFile, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	root, _ = os.OpenRoot(c.folder)
	if _, err := open(root, "x", c.api, byHand); err == nil {
		t.Fatal("a damaged index was replaced")
	}
	data, _ := os.ReadFile(c.folder + "/" + indexFile)
	w.equal(string(data), "{broken")
	_ = os.Remove(c.folder + "/" + indexFile)
	c.start()
}

func TestErrorsHaveNoDetails(t *testing.T) {
	w := newWorld(t)
	c := w.open("first", byHand)
	_, err := c.api.File(context.Background(), "my-secret-id")
	if err == nil || strings.Contains(err.Error(), "SECRET") || strings.Contains(err.Error(), "secret") {
		t.Fatal(err)
	}
	w.server.Close()
	_, err = c.api.File(context.Background(), "my-secret-id")
	if !errors.Is(err, google.ErrOffline) || strings.Contains(err.Error(), "secret") {
		t.Fatal(err)
	}
}

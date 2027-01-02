// Package drive keeps drawings in Google Drive, with a copy on this computer.
//
// Every save goes to the copy first. A worker uploads it, so nobody waits for the
// network, and being offline is only a longer wait. When both sides changed, the
// store hands out the other version together with the last common one, and the
// page merges them.
package drive

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/kladostack/kladodraw/internal/folderlock"
	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/store"
)

// ErrInUse means that another running copy of the app has the same account open.
var ErrInUse = errors.New("Google Drive is in use by another copy of the app")

// timing holds how long the worker waits. Tests use shorter times.
type timing struct {
	tick      time.Duration
	settle    time.Duration // from the last save to its upload
	maxSettle time.Duration // from the first save to its upload
	check     time.Duration // between looks at an open drawing
	open      time.Duration // how long a drawing counts as open after a look at it
	busy      time.Duration // after Google asked to slow down
	list      time.Duration // how long a list is good enough
	closing   time.Duration // for the last upload when the app stops
}

var usual = timing{
	tick:      500 * time.Millisecond,
	settle:    1500 * time.Millisecond,
	maxSettle: 8 * time.Second,
	check:     10 * time.Second,
	open:      15 * time.Second,
	busy:      time.Minute,
	list:      30 * time.Second,
	closing:   5 * time.Second,
}

const (
	folderName = "Kladodraw"
	// quickOpen is for a drawing that is on this computer already.
	quickOpen = 4 * time.Second
	slowOpen  = 2 * time.Minute
	quickList = 10 * time.Second
	// offlineList is for a list while the last call did not get through.
	offlineList = 2 * time.Second
	reserved    = 40 // IDs for drawings that are created without a connection
)

type Store struct {
	api     *google.Drive
	account string
	timing  timing
	unlock  func()
	stop    context.CancelFunc
	work    sync.WaitGroup

	listing sync.Mutex // one look at the list at a time

	mu    sync.Mutex
	files files
	live  map[string]*live
	// former leads from the name that a page still uses to its drawing. Such a
	// name is not given away, or the page would write into another drawing.
	former map[string]string
	state  store.State // of the connection
	listed time.Time
}

// live is what the app knows about a drawing only while it runs.
type live struct {
	turn     chan struct{} // held during an exchange with Google
	seen     time.Time     // when the page asked for it last
	synced   time.Time
	first    time.Time // the first save that was not uploaded
	last     time.Time // the last one
	notUntil time.Time
	problem  store.State
}

var _ store.Store = (*Store)(nil)

// Open uses root for the copies on this computer. It takes over root.
func Open(root *os.Root, account string, api *google.Drive) (*Store, error) {
	return open(root, account, api, usual)
}

func open(root *os.Root, account string, api *google.Drive, timing timing) (*Store, error) {
	unlock, busy := folderlock.TryLock(root)
	if busy {
		_ = root.Close()
		return nil, ErrInUse
	}
	s := &Store{
		api: api, account: account, timing: timing, unlock: unlock,
		live: map[string]*live{}, former: map[string]string{},
	}
	var err error
	if s.files, err = openFiles(root); err != nil {
		if unlock != nil {
			unlock()
		}
		_ = root.Close()
		return nil, err
	}
	ctx, stop := context.WithCancel(context.Background())
	s.stop = stop
	s.work.Add(1)
	go s.run(ctx)
	return s, nil
}

// Close uploads what it can in a few seconds. The rest waits on the disk.
func (s *Store) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), s.timing.closing)
	defer cancel()
	s.Flush(ctx)
	s.stop()
	s.work.Wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.unlock != nil {
		s.unlock()
	}
	return s.files.root.Close()
}

func (s *Store) liveOf(id string) *live {
	if s.live[id] == nil {
		s.live[id] = &live{turn: make(chan struct{}, 1)}
	}
	return s.live[id]
}

// find needs the lock.
func (s *Store) find(name string) (*entry, error) {
	for _, e := range s.files.Entries {
		if e.Name == name {
			return e, nil
		}
	}
	if e := s.files.Entries[s.former[name]]; e != nil {
		return e, nil
	}
	return nil, store.ErrNotFound
}

func (s *Store) List(ctx context.Context) ([]store.Drawing, error) {
	s.listing.Lock()
	s.mu.Lock()
	old, isOffline := time.Since(s.listed) > s.timing.list, s.state != store.Stored
	s.mu.Unlock()
	if old {
		limit := quickList
		if isOffline {
			limit = offlineList // it is only a try
		}
		limited, cancel := context.WithTimeout(ctx, limit)
		s.report(s.refresh(limited))
		cancel()
	}
	s.listing.Unlock()

	s.mu.Lock()
	defer s.mu.Unlock()
	drawings := []store.Drawing{}
	for _, e := range s.files.Entries {
		if !e.Gone || e.pending() {
			drawings = append(drawings, store.Drawing{Name: e.Name, Modified: e.Modified, Waiting: e.pending()})
		}
	}
	slices.SortFunc(drawings, func(a, b store.Drawing) int {
		if order := b.Modified.Compare(a.Modified); order != 0 {
			return order
		}
		return strings.Compare(a.Name, b.Name)
	})
	return drawings, nil
}

// Read returns the copy on this computer. It asks for a newer version first, but
// not for long when there is a copy.
func (s *Store) Read(ctx context.Context, name string) ([]byte, store.Revision, error) {
	s.mu.Lock()
	e, err := s.find(name)
	if err != nil {
		s.mu.Unlock()
		return nil, "", err
	}
	id, hasCopy := e.ID, e.Local != ""
	s.mu.Unlock()

	wait := slowOpen
	if hasCopy {
		wait = quickOpen
	}
	limited, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	problem := s.exchange(limited, id, false)

	s.mu.Lock()
	defer s.mu.Unlock()
	e = s.files.Entries[id]
	switch {
	case e == nil || e.Gone && !e.pending():
		return nil, "", store.ErrNotFound
	case e.Local == "" && problem != nil:
		return nil, "", translate(problem)
	case e.Local == "":
		return nil, "", store.ErrOffline
	}
	s.liveOf(id).seen = time.Now()
	data, err := s.files.content(e.Local)
	if err != nil && !e.pending() {
		// Google Drive has the same version, so the next try downloads it again.
		e.Local, e.Remote, e.Base = "", "", ""
		return nil, "", errors.Join(err, s.files.save())
	}
	return data, store.Revision(e.Local), err
}

func (s *Store) Revision(_ context.Context, name string) (store.Revision, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.find(name)
	if err != nil {
		return "", err
	}
	s.liveOf(e.ID).seen = time.Now()
	if e.Gone {
		return "", store.ErrNotFound
	}
	return e.revision(), nil
}

// Newer gives the copy on this computer to a page that does not have it yet.
// Only then can the page merge the version from Google Drive with it.
func (s *Store) Newer(_ context.Context, name string, known store.Revision) (store.Newer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.find(name)
	if err != nil {
		return store.Newer{}, err
	}
	if e.Gone || e.Local == "" {
		return store.Newer{}, store.ErrNotFound
	}
	if e.Outside == "" || string(known) != e.Local {
		data, err := s.files.content(e.Local)
		return store.Newer{Content: data, Revision: store.Revision(e.Local)}, err
	}
	newer := store.Newer{Revision: e.revision()}
	if newer.Content, err = s.files.content(e.Outside); err != nil {
		return store.Newer{}, err
	}
	if e.Base != "" {
		newer.Base, err = s.files.content(e.Base)
	}
	return newer, err
}

func (s *Store) Status(name string) store.Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.find(name)
	if err != nil {
		return store.Status{}
	}
	status := store.Status{ReadOnly: !e.CanEdit}
	switch {
	case s.state != store.Stored:
		status.State = s.state
	case !e.pending():
	case s.liveOf(e.ID).problem != store.Stored:
		status.State = s.liveOf(e.ID).problem
	default:
		status.State = store.Waiting
	}
	return status
}

func (s *Store) Key(name string) (place, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	place = "google-drive/" + s.account
	if e, err := s.find(name); err == nil {
		return place, e.ID
	}
	return place, name
}

func (s *Store) Create(ctx context.Context, name string, data []byte) (store.Revision, error) {
	if !store.ValidNewName(name) {
		return "", store.ErrInvalidName
	}
	s.mu.Lock()
	taken, empty := s.isTaken(name, ""), len(s.files.IDs) == 0
	s.mu.Unlock()
	if taken {
		return "", store.ErrExists
	}
	if empty {
		if err := s.reserve(ctx); err != nil {
			return "", translate(err)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.isTaken(name, "") {
		return "", store.ErrExists
	}
	if len(s.files.IDs) == 0 {
		return "", store.ErrOffline
	}
	hash, err := s.files.put(data)
	if err != nil {
		return "", err
	}
	id := s.files.IDs[0]
	s.files.IDs = s.files.IDs[1:]
	s.files.Entries[id] = &entry{
		ID: id, Name: name, Title: name, IsNew: true, Owned: true, CanEdit: true,
		Modified: time.Now(), Local: hash,
	}
	for other, e := range s.files.Entries {
		// The user saved the changes of a drawing that is gone under a new name.
		if e.Gone && other != id && e.Local == hash {
			delete(s.files.Entries, other)
		}
	}
	s.changed(id)
	return store.Revision(hash), s.files.save()
}

func (s *Store) Write(_ context.Context, name string, data []byte, base store.Revision) (store.Revision, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.find(name)
	if err != nil {
		return "", err
	}
	next := store.RevisionOf(data)
	switch {
	case e.Gone:
		return "", store.ErrNotFound
	case string(next) == e.Local && e.Outside == "": // a retry of a save that worked
		return next, nil
	case base != e.revision():
		return "", store.ErrChanged
	case !e.CanEdit:
		return "", store.ErrReadOnly
	}
	hash, err := s.files.put(data)
	if err != nil {
		return "", err
	}
	before := *e
	if e.Outside != "" {
		// The page merged the other version into this one.
		e.Outside, e.Base = "", e.Remote
	}
	e.Local, e.Modified = hash, time.Now()
	if err := s.files.save(); err != nil {
		*e = before
		return "", err
	}
	s.changed(e.ID)
	return next, nil
}

func (s *Store) Rename(_ context.Context, from, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, err := s.find(from)
	switch {
	case err != nil:
		return err
	case e.Gone:
		return store.ErrNotFound
	case !store.ValidNewName(to):
		return store.ErrInvalidName
	case s.isTaken(to, e.ID):
		return store.ErrExists
	case !e.CanEdit:
		return store.ErrReadOnly
	}
	before := *e
	s.rename(e, to)
	e.Title, e.Renamed = to, !e.IsNew
	if err := s.files.save(); err != nil {
		*e = before
		return err
	}
	s.changed(e.ID)
	return nil
}

// Delete moves the drawing to the trash of Google Drive. Only its owner may.
func (s *Store) Delete(ctx context.Context, name string, base store.Revision) error {
	s.mu.Lock()
	e, err := s.find(name)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	id := e.ID
	s.mu.Unlock()
	if err := s.exchange(ctx, id, true); err != nil {
		return translate(err)
	}
	s.mu.Lock()
	e = s.files.Entries[id]
	switch {
	case e == nil || e.Gone:
		err = store.ErrNotFound
	case e.revision() != base || e.pending():
		err = store.ErrChanged
	case !e.Owned:
		err = store.ErrReadOnly
	}
	s.mu.Unlock()
	if err != nil {
		return err
	}
	if err := s.api.Trash(ctx, id); err != nil {
		return translate(err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.files.Entries, id)
	return s.files.save()
}

// ErrNotDrawing means that the user picked some other file.
var ErrNotDrawing = errors.New("the file is not a drawing")

// Add takes in a drawing that the user picked, and returns its name here.
func (s *Store) Add(ctx context.Context, id string) (string, error) {
	file, err := s.api.File(ctx, id)
	if err != nil {
		return "", err
	}
	if file.Trashed {
		return "", store.ErrNotFound
	}
	if !strings.HasSuffix(file.Name, store.Extension) {
		return "", ErrNotDrawing
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.know(file)
	return s.files.Entries[id].Name, s.files.save()
}

// Reconnected looks at everything again after a new sign-in.
func (s *Store) Reconnected() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state, s.listed = store.Stored, time.Time{}
	for _, l := range s.live {
		l.notUntil, l.synced, l.problem = time.Time{}, time.Time{}, store.Stored
	}
}

// Waiting counts the drawings with changes that are only on this computer.
func (s *Store) Waiting() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.waiting())
}

// SignedOut tells whether Google rejected the sign-in.
func (s *Store) SignedOut() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state == store.SignIn
}

// Offline reports whether Google Drive could not be reached the last time.
func (s *Store) Offline() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state == store.Offline
}

func (s *Store) waiting() []string {
	var ids []string
	for id, e := range s.files.Entries {
		if e.pending() {
			ids = append(ids, id)
		}
	}
	return ids
}

// Flush uploads now what can be uploaded.
func (s *Store) Flush(ctx context.Context) {
	s.mu.Lock()
	ids := s.waiting()
	s.mu.Unlock()
	var work sync.WaitGroup
	for _, id := range ids {
		work.Go(func() { _ = s.exchange(ctx, id, true) })
	}
	work.Wait()
}

// Forget removes the copies from this computer, except for changes that are
// nowhere else. Close the store afterwards.
func (s *Store) Forget() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, e := range s.files.Entries {
		if !e.pending() {
			delete(s.files.Entries, id)
		}
	}
	return s.files.save()
}

// changed starts the wait for the upload.
func (s *Store) changed(id string) {
	l := s.liveOf(id)
	l.last = time.Now()
	if l.first.IsZero() {
		l.first = l.last
	}
}

func translate(err error) error {
	var api *google.APIError
	switch {
	case google.NotFound(err):
		return store.ErrNotFound
	case errors.Is(err, google.ErrOffline):
		return store.ErrOffline
	case errors.Is(err, google.ErrSignIn), errors.Is(err, google.ErrScope):
		return store.ErrSignIn
	case errors.As(err, &api) && api.Status == 403:
		return store.ErrReadOnly
	}
	return err
}

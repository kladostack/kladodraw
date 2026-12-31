package drive

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/store"
)

// run exchanges every drawing that is open or has changes.
func (s *Store) run(ctx context.Context) {
	defer s.work.Done()
	ticker := time.NewTicker(s.timing.tick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		s.mu.Lock()
		var due []string
		for id, e := range s.files.Entries {
			if s.isDue(e, time.Now()) {
				due = append(due, id)
			}
		}
		few := len(s.files.IDs) < reserved/4 && s.state == store.Stored && len(due) > 0
		s.mu.Unlock()
		for _, id := range due {
			s.work.Go(func() { _ = s.exchange(ctx, id, true) })
		}
		if few {
			s.work.Go(func() { _ = s.reserve(ctx) })
		}
	}
}

func (s *Store) isDue(e *entry, now time.Time) bool {
	l := s.liveOf(e.ID)
	if now.Before(l.notUntil) {
		return false
	}
	isOpen := now.Sub(l.seen) < s.timing.open
	// A version that waits for the page needs nothing from Google.
	if e.pending() && e.Outside == "" && !e.Gone && l.problem == store.Stored && s.state == store.Stored {
		return now.Sub(l.last) > s.timing.settle || now.Sub(l.first) > s.timing.maxSettle
	}
	return (isOpen || e.pending() || e.Upload != nil) && now.Sub(l.synced) > s.timing.check
}

// reserve gets IDs, so that a drawing can be created without a connection.
func (s *Store) reserve(ctx context.Context) error {
	ids, err := s.api.NewIDs(ctx, reserved)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.files.IDs) < reserved/4 {
		s.files.IDs = append(s.files.IDs, ids...)
		return s.files.save()
	}
	return nil
}

// report remembers what an exchange says about the connection.
func (s *Store) report(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var api *google.APIError
	switch {
	case errors.Is(err, google.ErrSignIn), errors.Is(err, google.ErrScope):
		s.state = store.SignIn
	case errors.Is(err, google.ErrOffline):
		s.state = store.Offline
	case err == nil || errors.As(err, &api):
		s.state = store.Stored
	}
}

// problemOf tells what keeps one drawing from being uploaded.
func problemOf(err error) (problem store.State, isBusy bool) {
	var api *google.APIError
	if !errors.As(err, &api) {
		if err == nil || errors.Is(err, google.ErrOffline) || errors.Is(err, google.ErrSignIn) {
			return store.Stored, false
		}
		return store.Failed, false
	}
	reason := strings.ToLower(api.Reason)
	switch {
	case strings.Contains(reason, "quotaexceeded"):
		return store.Full, true
	case api.Status == http.StatusTooManyRequests || strings.Contains(reason, "ratelimit") || api.Status >= 500:
		return store.Waiting, true
	case api.Status == http.StatusForbidden:
		return store.NoAccess, false
	}
	return store.Failed, false
}

// exchange brings a drawing and its file in Google Drive together. Only one runs
// at a time for a drawing. Without upload it only looks for a newer version.
func (s *Store) exchange(ctx context.Context, id string, upload bool) error {
	s.mu.Lock()
	l := s.liveOf(id)
	s.mu.Unlock()
	select {
	case l.turn <- struct{}{}:
	case <-ctx.Done():
		return google.ErrOffline
	}
	defer func() { <-l.turn }()

	err := s.sync(ctx, id, upload)
	if ctx.Err() == nil || !errors.Is(err, google.ErrOffline) {
		s.report(err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	problem, isBusy := problemOf(err)
	l.synced, l.problem = now, problem
	if err != nil {
		l.notUntil = now.Add(s.timing.check)
		if isBusy {
			l.notUntil = now.Add(s.timing.busy)
		}
	}
	if e := s.files.Entries[id]; e == nil || !e.pending() {
		l.first = time.Time{}
	} else if err == nil {
		l.first = now // the next upload waits for a pause again
	}
	return err
}

func (s *Store) sync(ctx context.Context, id string, upload bool) error {
	e, ok := s.snapshot(id)
	if !ok {
		return nil
	}
	if e.IsNew {
		if !upload {
			return nil
		}
		return s.create(ctx, e)
	}
	file, err := s.look(ctx, id)
	if err != nil || file.Trashed {
		return err
	}
	if e.Upload != nil {
		if err := s.checkUpload(ctx, e, false); err != nil {
			return err
		}
		if e, ok = s.snapshot(id); !ok {
			return nil
		}
	}
	// The version that waits is merged first, so none is skipped.
	if e.Outside == "" && file.SHA256 != e.Remote {
		if err := s.take(ctx, id, file.SHA256); err != nil {
			return err
		}
		if e, ok = s.snapshot(id); !ok {
			return nil
		}
	}
	if !upload {
		return nil
	}
	if e.Renamed {
		if err := s.api.Rename(ctx, id, e.Title); err != nil {
			return err
		}
		if err := s.update(id, func(now *entry) { now.Renamed = now.Title != e.Title }); err != nil {
			return err
		}
	}
	if e.Outside == "" && e.Local != "" && e.Local != e.Remote {
		return s.upload(ctx, e, file)
	}
	return nil
}

func (s *Store) snapshot(id string) (entry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.files.Entries[id]
	if e == nil {
		return entry{}, false
	}
	return *e, true
}

func (s *Store) update(id string, change func(*entry)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.files.Entries[id]; e != nil {
		before := *e
		if change(e); before != *e {
			return s.files.save()
		}
	}
	return nil
}

// look asks Google Drive about a file. A drawing that is gone keeps its changes.
func (s *Store) look(ctx context.Context, id string) (google.File, error) {
	file, err := s.api.File(ctx, id)
	if google.NotFound(err) {
		file, err = google.File{ID: id, Trashed: true}, nil
	}
	if err != nil {
		return file, err
	}
	if file.Trashed {
		return file, s.update(id, func(e *entry) { e.Gone = true })
	}
	if file.SHA256 == "" {
		// Google gives a checksum only "if available".
		data, err := s.api.Download(ctx, id)
		if err != nil {
			return file, err
		}
		file.SHA256 = string(store.RevisionOf(data))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.files.Entries[id]
	if e == nil {
		return file, nil
	}
	before := *e
	s.know(file)
	if before != *e {
		return file, s.files.save()
	}
	return file, nil
}

// take downloads the version that is in Google Drive now.
func (s *Store) take(ctx context.Context, id, hash string) error {
	if e, _ := s.snapshot(id); e.Local == hash {
		return s.update(id, func(e *entry) {
			if e.Outside == "" {
				e.Remote, e.Base = hash, hash
			}
		})
	}
	data, err := s.api.Download(ctx, id)
	if err != nil {
		return err
	}
	if string(store.RevisionOf(data)) != hash {
		return nil // changed again meanwhile, so the next look finds that version
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.files.Entries[id]
	if e == nil || e.Outside != "" {
		return nil
	}
	if _, err := s.files.put(data); err != nil {
		return err
	}
	if e.Local == "" || e.Local == e.Remote {
		e.Local, e.Base = hash, hash
	} else {
		e.Outside = hash
	}
	e.Remote = hash
	return s.files.save()
}

func (s *Store) create(ctx context.Context, e entry) error {
	s.mu.Lock()
	folder := s.files.Folder
	data, err := s.files.content(e.Local)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	if folder == "" {
		if folder, err = s.api.Folder(ctx, folderName); err != nil {
			return err
		}
		s.mu.Lock()
		s.files.Folder = folder
		s.mu.Unlock()
	}
	// An earlier try may have worked without an answer. Then that version is there,
	// and not the one that is newest now.
	hash := e.Local
	if e.Upload != nil {
		hash = e.Upload.Hash
		s.mu.Lock()
		data, err = s.files.content(hash)
		s.mu.Unlock()
		if err != nil {
			return err
		}
	} else if err := s.update(e.ID, func(now *entry) { now.Upload = &upload{Hash: hash} }); err != nil {
		return err
	}
	_, err = s.api.Create(ctx, e.ID, e.Title, folder, data)
	var api *google.APIError
	if errors.As(err, &api) && api.Status == http.StatusConflict {
		err = nil
	}
	if google.NotFound(err) {
		// The user deleted our folder. The next try makes a new one.
		s.mu.Lock()
		s.files.Folder = ""
		s.mu.Unlock()
	}
	if err != nil {
		return err
	}
	return s.update(e.ID, func(now *entry) {
		now.IsNew, now.Upload = false, nil
		now.Remote, now.Base = hash, hash
		now.Renamed = now.Title != e.Title
	})
}

// upload replaces the version that look found just before. Google Drive cannot be
// asked to do so only when nothing changed, so the result is checked.
func (s *Store) upload(ctx context.Context, e entry, file google.File) error {
	if !file.Capabilities.CanEdit {
		return &google.APIError{Status: http.StatusForbidden, Reason: "read only"}
	}
	s.mu.Lock()
	data, err := s.files.content(e.Local)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	planned := upload{Hash: e.Local, Base: e.Base, Before: file.Head}
	if err := s.update(e.ID, func(now *entry) { now.Upload = &planned }); err != nil {
		return err
	}
	if _, err := s.api.Upload(ctx, e.ID, data); err != nil {
		return err
	}
	return s.checkUpload(ctx, entry{ID: e.ID, Upload: &planned}, true)
}

// checkUpload finds a version that somebody saved between our last look and our
// upload. It was replaced without being merged, so it is fetched and merged now.
// isDone means that Google confirmed the upload.
func (s *Store) checkUpload(ctx context.Context, e entry, isDone bool) error {
	planned := *e.Upload
	data, err := func() ([]byte, error) {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.files.content(planned.Hash)
	}()
	if err != nil {
		return err
	}
	revisions, err := s.api.Revisions(ctx, e.ID)
	if err != nil {
		return err
	}
	lost := lostRevision(revisions, planned.Before, data)
	if !lost.arrived {
		if isDone {
			return nil // the list is behind, so the next exchange checks again
		}
		return s.update(e.ID, func(now *entry) { now.Upload = nil })
	}
	var between []byte
	if lost.id != "" {
		if between, err = s.api.DownloadRevision(ctx, e.ID, lost.id); err != nil {
			return fmt.Errorf("a version saved at the same time was not fetched: %w", err)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.files.Entries[e.ID]
	if now == nil {
		return nil
	}
	now.Upload, now.Remote = nil, planned.Hash
	if between == nil {
		now.Base = planned.Hash
		return s.files.save()
	}
	hash, err := s.files.put(between)
	if err != nil {
		return err
	}
	now.Base, now.Outside = planned.Base, hash
	return s.files.save()
}

type found struct {
	arrived bool   // our version is in the list
	id      string // the version that ours replaced unseen
}

func lostRevision(revisions []google.Revision, before string, ours []byte) found {
	sum := md5.Sum(ours) // Google names revisions by MD5 only
	hash := hex.EncodeToString(sum[:])
	from := slices.IndexFunc(revisions, func(r google.Revision) bool { return r.ID == before })
	if from < 0 {
		// Without the version from before, nobody can tell what came after it. An
		// older version with our content proves nothing.
		return found{arrived: len(revisions) > 0 && revisions[len(revisions)-1].MD5 == hash}
	}
	at := slices.IndexFunc(revisions[from+1:], func(r google.Revision) bool { return r.MD5 == hash })
	switch {
	case at < 0:
		return found{}
	case at == 0:
		return found{arrived: true}
	}
	return found{arrived: true, id: revisions[from+at].ID}
}

// refresh learns about drawings that were added, renamed, or removed.
func (s *Store) refresh(ctx context.Context) error {
	list, err := s.api.Files(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	missing := []string{}
	for _, file := range list {
		if strings.HasSuffix(file.Name, store.Extension) {
			s.know(file)
		}
	}
	for id, e := range s.files.Entries {
		if !e.IsNew && !slices.ContainsFunc(list, func(file google.File) bool { return file.ID == id }) {
			missing = append(missing, id)
		}
	}
	s.listed = time.Now()
	err = s.files.save()
	s.mu.Unlock()
	if err != nil {
		return err
	}
	// Drawings of other people are missing in the list, so each one is asked for.
	var work sync.WaitGroup
	places := make(chan struct{}, 6)
	for _, id := range missing {
		work.Go(func() {
			places <- struct{}{}
			defer func() { <-places }()
			file, err := s.api.File(ctx, id)
			if google.NotFound(err) || err == nil && file.Trashed {
				_ = s.update(id, func(e *entry) { e.Gone = true })
			} else if err == nil {
				s.mu.Lock()
				s.know(file)
				s.mu.Unlock()
			}
		})
	}
	work.Wait()
	return nil
}

// know needs the lock. It takes over what Google Drive tells about a file.
func (s *Store) know(file google.File) {
	e := s.files.Entries[file.ID]
	if e == nil {
		e = &entry{ID: file.ID}
		s.files.Entries[file.ID] = e
	}
	e.Gone, e.Owned, e.CanEdit = false, file.OwnedByMe, file.Capabilities.CanEdit
	if e.Local == "" || e.Local == e.Remote {
		e.Modified = file.Modified
	}
	if !e.Renamed && !e.IsNew && (e.Name == "" || e.Title != file.Name) {
		e.Title = file.Name
		s.rename(e, s.freeName(file.Name, e.ID))
	}
}

func (s *Store) rename(e *entry, name string) {
	if e.Name != "" && e.Name != name {
		s.former[e.Name] = e.ID
	}
	e.Name = name
}

func (s *Store) isTaken(name, except string) bool {
	if id := s.former[name]; id != "" && id != except {
		return true
	}
	for id, e := range s.files.Entries {
		if id != except && strings.EqualFold(e.Name, name) {
			return true
		}
	}
	return false
}

// maxTitle in bytes leaves room for a number and the extension.
const maxTitle = 180

// freeName turns a name from Google Drive into one that is valid and unique here.
func (s *Store) freeName(title, id string) string {
	clean := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		return r
	}, strings.ToValidUTF8(strings.TrimSuffix(title, store.Extension), "-"))
	if len(clean) > maxTitle {
		clean = strings.ToValidUTF8(clean[:maxTitle], "")
	}
	clean = strings.Trim(clean, " .")
	if !store.ValidNewName(clean + store.Extension) {
		clean = "Drawing"
	}
	name := clean + store.Extension
	for number := 2; s.isTaken(name, id); number++ {
		// Not in round brackets, because sync tools name their second files so.
		name = fmt.Sprintf("%s [%d]%s", clean, number, store.Extension)
	}
	return name
}

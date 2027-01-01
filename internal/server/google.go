package server

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/kladostack/kladodraw/internal/config"
	"github.com/kladostack/kladodraw/internal/google"
	"github.com/kladostack/kladodraw/internal/store"
	"github.com/kladostack/kladodraw/internal/store/drive"
)

// lastUpload is how long disconnecting waits for changes to be uploaded.
const lastUpload = 20 * time.Second

type connection struct {
	session *google.Session
	store   *drive.Store
}

// visit is what became of the last visit to the pages of Google.
type visit struct {
	signIn  *google.SignIn
	pick    bool
	State   string `json:"state"` // waiting, done, or failed
	Message string `json:"message,omitempty"`
	Drawing string `json:"drawing,omitempty"`
}

type googleState struct {
	Available bool   `json:"available"`
	Account   string `json:"account"`
	// SignedOut is true when Google does not accept the sign-in any more.
	SignedOut bool `json:"signedOut"`
	// Remembered is false when the sign-in ends with the app.
	Remembered bool   `json:"remembered"`
	Waiting    int    `json:"waiting"`
	Problem    string `json:"problem,omitempty"`
	Visit      *visit `json:"visit"`
}

// reopenDrive continues with the account of the last run.
func (s *Server) reopenDrive() {
	data, err := s.config.Account()
	if data == nil && err == nil {
		return
	}
	var account google.Account
	if err == nil {
		err = json.Unmarshal(data, &account)
	}
	if err == nil {
		err = s.openDrive(google.NewSession(account))
	}
	if err != nil {
		s.driveProblem = driveProblem(err)
	}
}

func driveProblem(err error) string {
	if errors.Is(err, drive.ErrInUse) {
		return "Google Drive is open in another running copy of Kladodraw. Stop that one, and start this one again."
	}
	return "The offline copies of Google Drive cannot be read. They were left as they are."
}

func (s *Server) openDrive(session *google.Session) error {
	root, err := s.config.OpenCopies(session.Account.ID)
	if err != nil {
		return err
	}
	opened, err := drive.Open(root, session.Account.ID, google.NewDrive(session))
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.drive, s.driveProblem = &connection{session, opened}, ""
	return nil
}

func (s *Server) connected() *connection {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.drive
}

func (s *Server) getGoogle(w http.ResponseWriter, _ *http.Request) {
	s.mu.RLock()
	result := googleState{Available: google.Available(), Problem: s.driveProblem}
	if s.visit != nil {
		shown := *s.visit
		result.Visit = &shown
	}
	s.mu.RUnlock()
	if now := s.connected(); now != nil {
		result.Account = now.session.Account.Email
		result.SignedOut = now.store.SignedOut()
		result.Remembered = now.session.Remembered()
		result.Waiting = now.store.Waiting()
	}
	reply(w, http.StatusOK, result)
}

// startSignIn returns the link to Google. The page opens it in a new tab.
func (s *Server) startSignIn(w http.ResponseWriter, r *http.Request) {
	var request struct{ Pick bool }
	if !decode(w, r, &request) {
		return
	}
	if !google.Available() {
		fail(w, http.StatusConflict, "no-google", "This copy of Kladodraw was built without Google Drive.")
		return
	}
	hint := ""
	if now := s.connected(); now != nil {
		hint = now.session.Account.Email
	}
	// The browser may use another port than the app, when a container publishes it.
	address := "http://127.0.0.1"
	if _, port, ok := strings.Cut(r.Host, ":"); ok {
		address += ":" + port
	}
	signIn, link := google.NewSignIn(address+"/google/callback", request.Pick, hint)
	s.mu.Lock()
	s.visit = &visit{signIn: signIn, pick: request.Pick, State: "waiting"}
	s.mu.Unlock()
	reply(w, http.StatusOK, map[string]string{"link": link})
}

// finishSignIn accepts one answer for each visit, and only with its state.
func (s *Server) finishSignIn(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	s.mu.Lock()
	now := s.visit
	if now == nil || now.signIn == nil || subtle.ConstantTimeCompare([]byte(query.Get("state")), []byte(now.signIn.State)) != 1 {
		s.mu.Unlock()
		http.Error(w, "This sign-in is not known. Start it again in Kladodraw.", http.StatusBadRequest)
		return
	}
	signIn := now.signIn
	now.signIn = nil
	s.mu.Unlock()

	// It has to finish also when the user closes the tab.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), time.Minute)
	defer cancel()
	drawing, err := s.useAnswer(ctx, signIn, now.pick, query.Get("error"), query.Get("code"), query.Get("picked_file_ids"))
	s.mu.Lock()
	now.State, now.Drawing = "done", drawing
	if err != nil {
		now.State, now.Message = "failed", signInProblem(err)
	}
	s.mu.Unlock()
	// The answer of Google should not stay in the address of the tab.
	http.Redirect(w, r, "/google/done", http.StatusSeeOther)
}

var (
	errDenied       = errors.New("denied")
	errOtherAccount = errors.New("other account")
	errNoPick       = errors.New("nothing picked")
)

func signInProblem(err error) string {
	for _, known := range []struct {
		err  error
		text string
	}{
		{errDenied, "Google Drive was not connected, because the access was not allowed."},
		{google.ErrScope, "Google Drive was not connected, because the access to files was not allowed."},
		{errOtherAccount, "This is another Google account than the connected one. Sign in with that one, or disconnect it first."},
		{errNoPick, "No drawing was picked."},
		{drive.ErrNotDrawing, "This file is not a Kladodraw drawing."},
		{google.ErrOffline, "Google could not be reached. Try again."},
		{google.ErrSignIn, "Google did not accept the sign-in. Try again."},
		{drive.ErrInUse, driveProblem(drive.ErrInUse)},
		{store.ErrNotFound, "This drawing is in the trash."},
	} {
		if errors.Is(err, known.err) {
			return known.text
		}
	}
	if google.NotFound(err) {
		return "Google did not give access to this file. Pick it again."
	}
	return "Google Drive reported a problem. Try again."
}

// useAnswer signs in, and takes in the drawing that was picked.
func (s *Server) useAnswer(ctx context.Context, signIn *google.SignIn, pick bool, problem, code, picked string) (string, error) {
	if problem != "" {
		return "", errDenied
	}
	picked, _, _ = strings.Cut(picked, ",")
	if pick && picked == "" {
		return "", errNoPick
	}
	if now := s.connected(); now != nil && pick {
		// The access belongs to the account and not to one sign-in. Google ends the
		// oldest of too many sign-ins, so a new one is only used when needed.
		if name, err := now.store.Add(ctx, picked); err == nil || errors.Is(err, drive.ErrNotDrawing) {
			return name, err
		}
	}
	token, err := signIn.Exchange(ctx, code)
	if err != nil {
		return "", err
	}
	account, err := google.AccountOf(ctx, token)
	if err != nil {
		return "", err
	}
	now := s.connected()
	if now != nil && now.session.Account.ID != account.ID {
		return "", errOtherAccount
	}
	if now == nil {
		session := google.NewSession(account)
		session.Use(token)
		if err := s.openDrive(session); err != nil {
			return "", err
		}
		data, err := json.Marshal(account)
		if err != nil {
			return "", err
		}
		if err := s.config.SaveAccount(data); err != nil {
			return "", err
		}
		now = s.connected()
	} else {
		now.session.Use(token)
		now.store.Reconnected()
	}
	if pick {
		return now.store.Add(ctx, picked)
	}
	return "", nil
}

const signInPage = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>Kladodraw</title>
<style>body{max-width:30rem;margin:20vh auto;padding:0 1rem;font:1.1rem system-ui,sans-serif;text-align:center}</style>
<p>TEXT</p>
<p>You can close this tab and go back to Kladodraw.</p>
</html>
`

func (s *Server) showSignInResult(w http.ResponseWriter, _ *http.Request) {
	text := "Google Drive is connected."
	s.mu.RLock()
	switch now := s.visit; {
	case now == nil || now.State == "waiting":
		text = "There is nothing to do here."
	case now.State == "failed":
		text = now.Message // one of our own texts
	case now.pick:
		text = "The drawing is open in Kladodraw."
	}
	s.mu.RUnlock()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = io.WriteString(w, strings.Replace(signInPage, "TEXT", text, 1))
}

// chooseDrive makes Google Drive the place for drawings.
func (s *Server) chooseDrive(w http.ResponseWriter, r *http.Request) {
	now := s.connected()
	if now == nil || errors.Is(now.session.Check(r.Context()), google.ErrSignIn) {
		fail(w, http.StatusConflict, "sign-in", "Sign in to Google Drive first.")
		return
	}
	err := s.config.Update(func(settings *config.Settings) {
		if settings.Storage != config.StorageDrive {
			settings.Storage, settings.LastDrawing = config.StorageDrive, ""
		}
	})
	if err != nil {
		failWith(w, err)
		return
	}
	s.mu.Lock()
	s.useDrive = true
	s.mu.Unlock()
	s.getState(w, r)
}

// disconnect removes the sign-in and the copies from this computer. Changes that
// are nowhere else stay on the disk, and only go on when the user agrees.
func (s *Server) disconnect(w http.ResponseWriter, r *http.Request) {
	var request struct{ Force bool }
	if !decode(w, r, &request) {
		return
	}
	now := s.connected()
	if now == nil {
		s.getState(w, r)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), lastUpload)
	defer cancel()
	if !request.Force {
		now.store.Flush(ctx)
		if now.store.Waiting() > 0 {
			fail(w, http.StatusConflict, "waiting", "Some changes are not in Google Drive yet.")
			return
		}
	}
	if err := s.config.RemoveAccount(); err != nil {
		failWith(w, err)
		return
	}
	err := s.config.Update(func(settings *config.Settings) {
		if settings.Storage == config.StorageDrive {
			settings.Storage, settings.LastDrawing = config.StorageFolder, ""
		}
	})
	s.mu.Lock()
	s.drive, s.useDrive, s.visit = nil, false, nil
	s.mu.Unlock()
	now.session.Forget()
	if err = errors.Join(err, now.store.Forget(), now.store.Close()); err != nil {
		failWith(w, err)
		return
	}
	s.getState(w, r)
}

package google

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

// Account is the Google account that is connected.
type Account struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}

// Token is what Google gives after a sign-in.
type Token struct {
	access  string
	refresh string
	expires time.Time
}

// SignIn is one visit to the pages of Google.
type SignIn struct {
	// State comes back with the answer, and proves that it belongs to this visit.
	State    string
	verifier string
	redirect string
}

// NewSignIn returns the link to open. With pick, Google also shows its file
// picker. A hint is the address of the account to use.
func NewSignIn(redirect string, pick bool, hint string) (*SignIn, string) {
	signIn := &SignIn{State: rand.Text(), verifier: rand.Text() + rand.Text(), redirect: redirect}
	challenge := sha256.Sum256([]byte(signIn.verifier))
	query := url.Values{
		"client_id":             {clientID},
		"redirect_uri":          {redirect},
		"response_type":         {"code"},
		"scope":                 {Scope},
		"access_type":           {"offline"},
		"prompt":                {"consent"},
		"state":                 {signIn.State},
		"code_challenge":        {base64.RawURLEncoding.EncodeToString(challenge[:])},
		"code_challenge_method": {"S256"},
	}
	if pick {
		query.Set("trigger_onepick", "true")
	}
	if hint != "" {
		query.Set("login_hint", hint)
	}
	return signIn, google.auth + "?" + query.Encode()
}

// Exchange turns the code from Google's answer into a token.
func (s *SignIn) Exchange(ctx context.Context, code string) (Token, error) {
	return requestToken(ctx, url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {s.verifier},
		"redirect_uri":  {s.redirect},
	})
}

func requestToken(ctx context.Context, form url.Values) (Token, error) {
	form.Set("client_id", clientID)
	form.Set("client_secret", clientSecret)
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, google.token, strings.NewReader(form.Encode()))
	if err != nil {
		return Token{}, ErrOffline
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	data, _, err := send(request)
	var api *APIError
	if errors.As(err, &api) && api.Reason == "invalid_grant" {
		return Token{}, ErrSignIn
	}
	if err != nil {
		return Token{}, err
	}
	var answer struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Seconds int    `json:"expires_in"`
		Scope   string `json:"scope"`
	}
	if json.Unmarshal(data, &answer) != nil || answer.Access == "" {
		return Token{}, &APIError{http.StatusOK, "an unreadable token answer"}
	}
	if answer.Scope != "" && !slices.Contains(strings.Fields(answer.Scope), Scope) {
		return Token{}, ErrScope
	}
	return Token{answer.Access, answer.Refresh, time.Now().Add(time.Duration(answer.Seconds) * time.Second)}, nil
}

// Session keeps one account signed in.
type Session struct {
	Account Account

	turn chan struct{} // held while a token is read or renewed

	mu         sync.Mutex
	token      Token
	loaded     bool
	remembered bool
}

// NewSession continues with the sign-in from the keychain, if there is one.
func NewSession(account Account) *Session {
	return &Session{Account: account, turn: make(chan struct{}, 1)}
}

// Use continues with a new sign-in of the same account.
func (s *Session) Use(token Token) {
	s.mu.Lock()
	if token.refresh == "" {
		token.refresh = s.token.refresh
	}
	s.token, s.loaded = token, true
	s.mu.Unlock()
	// Without a keychain the sign-in lasts until the app stops.
	remembered := token.refresh != "" && tokens.Set(s.Account.ID, token.refresh) == nil
	s.mu.Lock()
	s.remembered = remembered
	s.mu.Unlock()
}

// Remembered tells whether the sign-in is still there after the next start.
func (s *Session) Remembered() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.remembered || !s.loaded
}

// Forget removes the sign-in from this computer.
func (s *Session) Forget() {
	s.mu.Lock()
	s.token, s.loaded, s.remembered = Token{}, true, false
	s.mu.Unlock()
	_ = tokens.Delete(s.Account.ID)
}

// Check returns ErrSignIn when the user has to sign in again. Being offline is
// another error.
func (s *Session) Check(ctx context.Context) error {
	_, err := s.access(ctx, "")
	return err
}

// access returns a valid access token. It gives up a token that Google rejected.
func (s *Session) access(ctx context.Context, rejected string) (string, error) {
	select {
	case s.turn <- struct{}{}:
	case <-ctx.Done():
		return "", ErrOffline
	}
	// The keychain may ask the user something, so nobody waits for it forever.
	type result struct {
		access string
		err    error
	}
	done := make(chan result, 1)
	go func() {
		defer func() { <-s.turn }()
		access, err := s.renew(rejected)
		done <- result{access, err}
	}()
	select {
	case r := <-done:
		return r.access, r.err
	case <-ctx.Done():
		return "", ErrOffline
	}
}

func (s *Session) renew(rejected string) (string, error) {
	s.mu.Lock()
	token, loaded := s.token, s.loaded
	s.mu.Unlock()
	if !loaded {
		refresh, err := tokens.Get(s.Account.ID)
		s.mu.Lock()
		if !s.loaded {
			// A keychain that is locked now may be open at the next try.
			s.loaded = err == nil || errors.Is(err, errNoToken)
			s.token.refresh, s.remembered = refresh, err == nil && refresh != ""
		}
		token = s.token
		s.mu.Unlock()
	}
	if token.access != "" && token.access != rejected && time.Until(token.expires) > time.Minute {
		return token.access, nil
	}
	if token.refresh == "" {
		return "", ErrSignIn
	}
	next, err := requestToken(context.Background(), url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {token.refresh},
	})
	if err != nil {
		if errors.Is(err, ErrSignIn) || errors.Is(err, ErrScope) {
			s.mu.Lock()
			if s.token.refresh == token.refresh {
				s.token = Token{}
			}
			s.mu.Unlock()
			return "", ErrSignIn
		}
		return "", err
	}
	if next.refresh == "" {
		next.refresh = token.refresh
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.token.refresh != token.refresh {
		return "", ErrSignIn // signed out or in again meanwhile
	}
	s.token = next
	return next.access, nil
}

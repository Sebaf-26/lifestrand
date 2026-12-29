package tlzapp

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"go.uber.org/zap"
)

// Access with a password. Until one is chosen everything is open, as it always was. After that,
// every request needs a session, except for the login page and the static files it uses.
// Two programs can't type a password, and have a key each that only opens what they need:
// the sync service, and the one that sends the notes of Claude Code from a computer.

const (
	sessionCookie     = "lifestrand_session"
	sessionDuration   = 90 * 24 * time.Hour
	maxSessions       = 50
	maxNotesKeys      = 10
	minPasswordLength = 8
	maxPasswordLength = 1024 // bytes
	maxLoginSize      = 16 << 10
	minSyncKeyLength  = 32

	passwordIterations = 600_000
	passwordKeyLength  = 32

	freeAttempts   = 5
	firstLoginWait = 30 * time.Second
	maxLoginWait   = 5 * time.Minute
)

// what the sync service does here (see the class Timelinize in sync/sync.py)
var syncServiceEndpoints = []string{
	apiBasePath + "open-repositories",
	apiBasePath + "import",
	apiBasePath + "jobs",
	apiBasePath + "start-job",
}

type accessSession struct {
	Hash    string    `json:"hash"`
	Expires time.Time `json:"expires"`
}

// accessState is what is kept on disk. There is nothing in it that can be used to get in.
type accessState struct {
	Salt       string          `json:"salt,omitempty"`
	Password   string          `json:"password,omitempty"`
	Iterations int             `json:"iterations,omitempty"`
	Sessions   []accessSession `json:"sessions,omitempty"`
	NotesKeys  []string        `json:"notes_keys,omitempty"`
}

type loginAttempts struct {
	failed int
	until  time.Time
}

type accessControl struct {
	file        string
	syncKeyFile string
	off         bool // the way back in for who forgot the password
	log         *zap.Logger

	mu       sync.RWMutex
	state    accessState
	unusable bool // the file is there but can't be read: nobody gets in, instead of everybody

	loginMu  sync.Mutex // one attempt at a time
	attempts map[string]loginAttempts
}

func newAccessControl(file string, log *zap.Logger) *accessControl {
	a := &accessControl{
		file:        file,
		syncKeyFile: os.Getenv("TLZ_SYNC_KEY_FILE"),
		off:         os.Getenv("TLZ_PASSWORD_OFF") != "",
		log:         log,
		attempts:    make(map[string]loginAttempts),
	}
	data, err := os.ReadFile(file)
	if err == nil {
		err = json.Unmarshal(data, &a.state)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		a.unusable = true
		log.Error("the file with the password can't be read, so nobody can get in", zap.String("file", file), zap.Error(err))
	}
	if a.off {
		log.Warn("the password is turned off by TLZ_PASSWORD_OFF")
	}
	return a
}

func (a *accessControl) hasPassword() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.unusable || a.state.Password != ""
}

func (a *accessControl) locked() bool { return !a.off && a.hasPassword() }

// save has to be called with the lock held.
func (a *accessControl) save(state accessState) error {
	data, err := json.MarshalIndent(state, "", "\t")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(a.file), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(a.file), ".access-") // only its owner can read it
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Rename(tmp.Name(), a.file); err != nil {
		return err
	}
	a.state, a.unusable = state, false
	return nil
}

func hashSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

func newSecret() string {
	secret := make([]byte, 32) //nolint:mnd
	_, _ = rand.Read(secret)   // never fails
	return hex.EncodeToString(secret)
}

func sameSecret(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func derivePassword(password, salt string, iterations int) (string, error) {
	key, err := pbkdf2.Key(sha256.New, password, []byte(salt), iterations, passwordKeyLength)
	return hex.EncodeToString(key), err
}

func (a *accessControl) passwordIs(password string) bool {
	a.mu.RLock()
	state, unusable := a.state, a.unusable
	a.mu.RUnlock()
	if unusable || state.Password == "" || len(password) > maxPasswordLength {
		return false
	}
	derived, err := derivePassword(password, state.Salt, state.Iterations)
	return err == nil && sameSecret(derived, state.Password)
}

var errWrongPassword = errors.New("wrong password")

type tooManyAttemptsError struct{ wait time.Duration }

func (e tooManyAttemptsError) Error() string { return "too many attempts" }

// try checks the password, and makes who keeps getting it wrong wait longer and longer.
func (a *accessControl) try(address, password string) error {
	a.loginMu.Lock()
	defer a.loginMu.Unlock()
	now := time.Now()
	last := a.attempts[address]
	if wait := last.until.Sub(now); wait > 0 {
		return tooManyAttemptsError{wait}
	}
	if a.passwordIs(password) {
		delete(a.attempts, address)
		return nil
	}
	const manyAddresses = 1000
	if len(a.attempts) > manyAddresses {
		for k, v := range a.attempts {
			if now.After(v.until) {
				delete(a.attempts, k)
			}
		}
	}
	last.failed++
	last.until = now
	if over := last.failed - freeAttempts; over >= 0 {
		last.until = now.Add(min(firstLoginWait<<min(over, 5), maxLoginWait)) //nolint:mnd
	}
	a.attempts[address] = last
	return errWrongPassword
}

// newSession has to be called with the lock held, on the state that is about to be saved.
func (s *accessState) newSession() string {
	now := time.Now()
	token := newSecret()
	s.Sessions = slices.DeleteFunc(slices.Clone(s.Sessions), func(x accessSession) bool { return now.After(x.Expires) })
	s.Sessions = append(s.Sessions, accessSession{hashSecret(token), now.Add(sessionDuration)})
	if extra := len(s.Sessions) - maxSessions; extra > 0 {
		s.Sessions = s.Sessions[extra:]
	}
	return token
}

func (a *accessControl) login() (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	state := a.state
	token := state.newSession()
	return token, a.save(state)
}

func (a *accessControl) logout(token string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	state, hash := a.state, hashSecret(token)
	state.Sessions = slices.DeleteFunc(slices.Clone(state.Sessions), func(x accessSession) bool { return x.Hash == hash })
	if len(state.Sessions) == len(a.state.Sessions) {
		return nil
	}
	return a.save(state)
}

// setPassword changes the password, or removes it if it's empty. All the other sessions are closed.
func (a *accessControl) setPassword(password string) (string, error) {
	var state accessState
	var token string
	if password != "" {
		state.Salt, state.Iterations = newSecret(), passwordIterations
		var err error
		if state.Password, err = derivePassword(password, state.Salt, state.Iterations); err != nil {
			return "", err
		}
		token = state.newSession()
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	state.NotesKeys = a.state.NotesKeys
	return token, a.save(state)
}

func (a *accessControl) newNotesKey() (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	state, key := a.state, newSecret()
	state.NotesKeys = append(slices.Clone(state.NotesKeys), hashSecret(key))
	if extra := len(state.NotesKeys) - maxNotesKeys; extra > 0 {
		state.NotesKeys = state.NotesKeys[extra:]
	}
	return key, a.save(state)
}

func (a *accessControl) sessionValid(r *http.Request) bool {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return false
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	hash := hashSecret(cookie.Value)
	return slices.ContainsFunc(a.state.Sessions, func(x accessSession) bool {
		return sameSecret(x.Hash, hash) && time.Now().Before(x.Expires)
	})
}

func (a *accessControl) keyValid(r *http.Request) bool {
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || len(key) < minSyncKeyLength {
		return false
	}
	if slices.Contains(syncServiceEndpoints, r.URL.Path) && a.syncKeyFile != "" {
		// it's written by the sync service, which may start after this server
		expected, err := os.ReadFile(a.syncKeyFile)
		expectedKey := strings.TrimSpace(string(expected))
		return err == nil && len(expectedKey) >= minSyncKeyLength && sameSecret(key, expectedKey)
	}
	if r.URL.Path == apiBasePath+"integrations-upload" && r.URL.Query().Get("name") == "claude_code" {
		a.mu.RLock()
		defer a.mu.RUnlock()
		hash := hashSecret(key)
		return slices.ContainsFunc(a.state.NotesKeys, func(x string) bool { return sameSecret(x, hash) })
	}
	return false
}

// allowed returns whether the request can go on.
func (a *accessControl) allowed(r *http.Request) bool {
	if !a.locked() || a.sessionValid(r) || a.keyValid(r) {
		return true
	}
	return r.URL.Path == apiBasePath+"login" ||
		// the same for everybody, and without any personal data
		(strings.HasPrefix(r.URL.Path, "/resources/") && path.Clean(r.URL.Path) == r.URL.Path)
}

// serveLocked responds to who still has to enter the password.
func (s server) serveLocked(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	isPage := r.Method == http.MethodGet || r.Method == http.MethodHead
	for _, prefix := range []string{apiBasePath, "/pages/", "/repo/", "/ds-image/", "/cover", "/debug/"} {
		isPage = isPage && !strings.HasPrefix(r.URL.Path, prefix)
	}
	var page []byte
	var err error
	if isPage {
		page, err = fs.ReadFile(s.frontend, "login.html")
	}
	if !isPage || err != nil {
		handleError(w, r, Error{
			Err:        errors.New("not logged in"),
			HTTPStatus: http.StatusUnauthorized,
			Log:        "checking access",
			Message:    "Enter the password first.",
		})
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(page)
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	cookie := &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		MaxAge:   int(sessionDuration.Seconds()),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode, // strict would ask for the password again after following a link
		Secure:   r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https",
	}
	if token == "" {
		cookie.MaxAge = -1
	}
	http.SetCookie(w, cookie)
}

func remoteAddress(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// refusal is the response to a wrong password: it's for the person, and is not an error of this server.
func refusal(w http.ResponseWriter, err error) error {
	reason := "Wrong password"
	var tooMany tooManyAttemptsError
	if errors.As(err, &tooMany) {
		reason = fmt.Sprintf("Too many attempts. Try again in %d seconds", int(tooMany.wait.Seconds())+1)
	}
	return jsonResponse(w, map[string]any{"ok": false, "reason": reason}, nil)
}

type loginPayload struct {
	Password string `json:"password"`
}

func (s *server) handleLogin(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*loginPayload)
	access := s.app.access
	if !access.hasPassword() {
		return jsonResponse(w, map[string]any{"ok": true}, nil)
	}
	if err := access.try(remoteAddress(r), payload.Password); err != nil {
		s.log.Warn("wrong password", zap.String("address", remoteAddress(r)), zap.Error(err))
		return refusal(w, err)
	}
	token, err := access.login()
	if err != nil {
		return fmt.Errorf("saving the session: %w", err)
	}
	setSessionCookie(w, r, token)
	return jsonResponse(w, map[string]any{"ok": true}, nil)
}

func (s *server) handleLogout(w http.ResponseWriter, r *http.Request) error {
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		if err := s.app.access.logout(cookie.Value); err != nil {
			return fmt.Errorf("closing the session: %w", err)
		}
	}
	setSessionCookie(w, r, "")
	return jsonResponse(w, map[string]any{"ok": true}, nil)
}

func (s *server) handleAccess(w http.ResponseWriter, _ *http.Request) error {
	return jsonResponse(w, map[string]any{"password": s.app.access.hasPassword(), "off": s.app.access.off}, nil)
}

type changePasswordPayload struct {
	Current  string `json:"current"`
	Password string `json:"password"` // if empty, the password is removed
}

func (s *server) handleChangePassword(w http.ResponseWriter, r *http.Request) error {
	payload := r.Context().Value(ctxKeyPayload).(*changePasswordPayload)
	access := s.app.access
	if n := len([]rune(payload.Password)); payload.Password != "" && (n < minPasswordLength || len(payload.Password) > maxPasswordLength) {
		return jsonResponse(w, map[string]any{"ok": false, "reason": fmt.Sprintf("The password needs at least %d characters", minPasswordLength)}, nil)
	}
	if access.locked() {
		if err := access.try(remoteAddress(r), payload.Current); err != nil {
			return refusal(w, err)
		}
	}
	token, err := access.setPassword(payload.Password)
	if err != nil {
		return fmt.Errorf("saving the password: %w", err)
	}
	setSessionCookie(w, r, token)
	return jsonResponse(w, map[string]any{"ok": true}, nil)
}

// handleNotesKey creates the key for the program that sends the notes of Claude Code.
// It's only shown now, and it can't do anything else.
func (s *server) handleNotesKey(w http.ResponseWriter, _ *http.Request) error {
	if !s.app.access.hasPassword() {
		return jsonResponse(w, map[string]any{"key": ""}, nil)
	}
	key, err := s.app.access.newNotesKey()
	if err != nil {
		return fmt.Errorf("saving the key: %w", err)
	}
	return jsonResponse(w, map[string]any{"key": key}, nil)
}

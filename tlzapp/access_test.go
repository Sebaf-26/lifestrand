package tlzapp

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"go.uber.org/zap"
)

const testPassword = "a long password"

func testAccess(t *testing.T) *accessControl {
	t.Helper()
	return newAccessControl(filepath.Join(t.TempDir(), "conf", "access.json"), zap.NewNop())
}

func request(method, target, session, key string) *http.Request {
	r := httptest.NewRequest(method, target, nil)
	if session != "" {
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: session})
	}
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
	}
	return r
}

func TestAccessWithoutPassword(t *testing.T) {
	if a := testAccess(t); a.locked() || !a.allowed(request(http.MethodGet, "/api/settings", "", "")) {
		t.Error("everything has to be open until a password is set")
	}
}

func TestAccessLocked(t *testing.T) {
	syncKey := strings.Repeat("s", 64)
	keyFile := filepath.Join(t.TempDir(), "key")
	t.Setenv("TLZ_SYNC_KEY_FILE", keyFile)
	a := testAccess(t)
	session, err := a.setPassword(testPassword)
	if err != nil {
		t.Fatal(err)
	}
	if a.allowed(request(http.MethodGet, "/api/jobs", "", syncKey)) {
		t.Error("a key was accepted before it was created")
	}
	if err := os.WriteFile(keyFile, []byte(syncKey+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	notesKey, err := a.newNotesKey()
	if err != nil {
		t.Fatal(err)
	}

	for _, target := range []string{
		"/", "/settings", "/login.html", "/pages/today.html", "/api/settings", "/api/open-repositories", "/api/access", "/api/logs",
		"/api/change-password", "/api/notes-key", "/repo/x/data/y.jpg", "/ds-image/x", "/cover", "/debug/pprof/", "/debug/vars",
		"/resources/../api/settings", "/resources/..%2fpages/today.html", "/resources", "//resources/js/app.js", "/api/login/", "/API/login",
	} {
		if a.allowed(request(http.MethodGet, target, "", "")) {
			t.Errorf("%s is open", target)
		}
		if a.allowed(request(http.MethodGet, target, "wrong", "wrong")) {
			t.Errorf("%s is open with wrong secrets", target)
		}
		if !a.allowed(request(http.MethodGet, target, session, "")) {
			t.Errorf("%s is closed with a session", target)
		}
	}
	for _, target := range []string{"/api/login", "/resources/css/common.css"} {
		if !a.allowed(request(http.MethodGet, target, "", "")) {
			t.Errorf("%s is closed", target)
		}
	}
	for _, x := range []struct {
		key, target string
		allowed     bool
	}{
		{syncKey, "/api/import", true},
		{syncKey, "/api/jobs", true},
		{syncKey, "/api/search-items", false},
		{syncKey, "/api/change-password", false},
		{syncKey, "/api/integrations-upload?name=claude_code", false},
		{notesKey, "/api/integrations-upload?name=claude_code", true},
		{notesKey, "/api/integrations-upload?name=claude", false},
		{notesKey, "/api/integrations-upload?name=claude&name=claude_code", false},
		{notesKey, "/api/import", false},
	} {
		if a.allowed(request(http.MethodPost, x.target, "", x.key)) != x.allowed {
			t.Errorf("%s with key %.1s: expected %t", x.target, x.key, x.allowed)
		}
	}
}

func TestAccessSessions(t *testing.T) {
	a := testAccess(t)
	first, err := a.setPassword(testPassword)
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.login()
	if err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(a.file)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("the file can be read by others: %v %v", info.Mode(), err)
	}
	data, _ := os.ReadFile(a.file)
	for _, secret := range []string{testPassword, first, second} {
		if strings.Contains(string(data), secret) {
			t.Error("a secret was saved in the clear")
		}
	}

	valid := func(a *accessControl, session string) bool {
		return a.sessionValid(request(http.MethodGet, "/", session, ""))
	}
	again := newAccessControl(a.file, zap.NewNop())
	if !again.locked() || !valid(again, first) || !valid(again, second) || !again.passwordIs(testPassword) || again.passwordIs("another one") {
		t.Error("something was lost with a restart")
	}
	if err := a.logout(second); err != nil || valid(a, second) || !valid(a, first) {
		t.Error("logging out has to end that session, and only that")
	}
	third, err := a.setPassword("a different one")
	if err != nil || valid(a, first) || !valid(a, third) || a.passwordIs(testPassword) {
		t.Error("a new password has to end the other sessions")
	}
	a.state.Sessions[0].Expires = time.Now().Add(-time.Second)
	if valid(a, third) {
		t.Error("an expired session was accepted")
	}
	if _, err := a.setPassword(""); err != nil || a.locked() {
		t.Error("the password was not removed")
	}
}

func TestAccessBrokenFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "access.json")
	if err := os.WriteFile(file, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if a := newAccessControl(file, zap.NewNop()); !a.locked() || a.allowed(request(http.MethodGet, "/api/settings", "", "")) || a.passwordIs("") {
		t.Error("a broken file must not open everything")
	}
	t.Setenv("TLZ_PASSWORD_OFF", "1")
	if a := newAccessControl(file, zap.NewNop()); a.locked() {
		t.Error("the variable has to turn the password off")
	}
}

func TestAccessAttempts(t *testing.T) {
	a := testAccess(t)
	a.state = accessState{Salt: "salt", Iterations: 1}
	a.state.Password, _ = derivePassword(testPassword, "salt", 1)
	for range freeAttempts {
		if err := a.try("one", "wrong"); !errors.Is(err, errWrongPassword) {
			t.Fatal(err)
		}
	}
	var tooMany tooManyAttemptsError
	if err := a.try("one", testPassword); !errors.As(err, &tooMany) || tooMany.wait > firstLoginWait {
		t.Errorf("expected to wait, got %v", err)
	}
	if err := a.try("two", testPassword); err != nil {
		t.Errorf("another address has to get in: %v", err)
	}
	a.attempts["one"] = loginAttempts{failed: 100, until: time.Now().Add(-time.Second)}
	if err := a.try("one", "wrong"); !errors.Is(err, errWrongPassword) || time.Until(a.attempts["one"].until) > maxLoginWait {
		t.Errorf("the wait is wrong: %v", err)
	}
	a.attempts["one"] = loginAttempts{failed: 100}
	if err := a.try("one", testPassword); err != nil || a.attempts["one"].failed != 0 {
		t.Errorf("the right password has to start over: %v", err)
	}
}

func TestLoginPage(t *testing.T) {
	a := testAccess(t)
	if _, err := a.setPassword(testPassword); err != nil {
		t.Fatal(err)
	}
	s := server{app: &App{access: a}, log: zap.NewNop(), frontend: fstest.MapFS{"login.html": {Data: []byte("log in here")}}, mux: http.NewServeMux()}
	for target, expected := range map[string]int{"/": http.StatusOK, "/map": http.StatusOK, "/api/settings": http.StatusUnauthorized,
		"/pages/today.html": http.StatusUnauthorized, "/repo/a/b/c": http.StatusUnauthorized, "/debug/vars": http.StatusUnauthorized} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, request(http.MethodGet, target, "", ""))
		if w.Code != expected || (expected == http.StatusOK) != (w.Body.String() == "log in here") {
			t.Errorf("%s: got %d", target, w.Code)
		}
	}
}

package app

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGuard(t *testing.T) {
	h := Guard(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer func(v bool) { serverBuild = v }(serverBuild)
	for _, c := range []struct {
		name, path, host, header, origin string
		want                             int
	}{
		{"app page", "/wails/runtime", "localhost", "x-wails-client-id", "", 200},
		{"app page with origin", "/wails/runtime", "localhost", "x-wails-client-id", "wails://localhost", 200},
		{"windows", "/wails/runtime", "wails.localhost", "x-wails-client-id", "http://wails.localhost", 200},
		{"server build", "/wails/runtime", "127.0.0.1:34115", "x-wails-client-id", "http://127.0.0.1:34115", 200},
		{"server build on port 80", "/wails/runtime", "127.0.0.1", "x-wails-client-id", "http://127.0.0.1", 200},
		{"no-cors, form, image", "/wails/runtime", "localhost", "", "", 403},
		{"sandboxed preview", "/wails/runtime", "localhost", "x-wails-client-id", "null", 403},
		{"browser tab", "/wails/runtime", "localhost", "x-wails-client-id", "http://127.0.0.1:5173", 403},
		{"dev server on port 80", "/wails/runtime", "localhost", "x-wails-client-id", "http://localhost", 403},
		{"stream", "/wails/stream/poll", "localhost", "x-wails-stream-session", "", 200},
		{"foreign stream", "/wails/stream/send", "localhost", "x-wails-stream-session", "null", 403},
		{"stream without header", "/wails/stream/send", "localhost", "", "", 403},
		{"upload from the app", "/upload/attachment", "localhost", "x-ayaz-upload", "wails://localhost", 200},
		{"upload without the header", "/upload/attachment", "localhost", "", "", 403},
		{"upload from a sandboxed preview", "/upload/fs/id/a.png", "localhost", "x-ayaz-upload", "null", 403},
		{"upload from a browser tab", "/upload/fs/id/a.png", "localhost", "x-ayaz-upload", "http://127.0.0.1:5173", 403},
		{"everything else", "/index.html", "localhost", "", "null", 200},
	} {
		serverBuild = strings.HasPrefix(c.name, "server build")
		r := httptest.NewRequest(http.MethodPost, c.path, nil)
		r.Host = c.host
		if c.header != "" {
			r.Header.Set(c.header, map[bool]string{true: "1", false: "x"}[c.header == "x-ayaz-upload"])
		}
		if c.origin != "" {
			r.Header.Set("Origin", c.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
	}
}

func TestGuardWantsTheUploadHeaderToBeOne(t *testing.T) {
	h := Guard(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	r := httptest.NewRequest(http.MethodPost, "/upload/attachment", nil)
	r.Header.Set("X-Ayaz-Upload", "yes")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusForbidden {
		t.Errorf("upload with X-Ayaz-Upload: yes = %d, want 403", w.Code)
	}
}

func TestGuardWithToken(t *testing.T) {
	const token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	h := guardWithToken(token, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// No cookie -> 401 for HTTP and WebSocket upgrade.
	for _, hdrs := range []map[string]string{
		nil,
		{"Connection": "Upgrade", "Upgrade": "websocket"},
	} {
		req := httptest.NewRequest(http.MethodGet, "/wails/runtime", nil)
		for k, v := range hdrs {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("no cookie (%v): got %d, want 401", hdrs, rec.Code)
		}
	}

	// Wrong token -> 401.
	req := httptest.NewRequest(http.MethodGet, "/?token=wrong", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong token: got %d, want 401", rec.Code)
	}

	// Valid token -> sets HttpOnly SameSite=Strict cookie and redirects without token.
	req = httptest.NewRequest(http.MethodGet, "/?renderer=dom&token="+token, nil)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusFound {
		t.Fatalf("valid token: got %d, want 302", rec.Code)
	}
	if loc := rec.Header().Get("Location"); loc != "/?renderer=dom" {
		t.Fatalf("redirect location: got %q, want /?renderer=dom", loc)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != serverTokenCookie || cookies[0].Value != token ||
		!cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("unexpected cookie: %+v", cookies)
	}

	// Valid cookie -> 200.
	req = httptest.NewRequest(http.MethodGet, "/wails/runtime", nil)
	req.AddCookie(cookies[0])
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid cookie: got %d, want 200", rec.Code)
	}

	// Invalid cookie -> 401.
	req = httptest.NewRequest(http.MethodGet, "/wails/runtime", nil)
	req.AddCookie(&http.Cookie{Name: serverTokenCookie, Value: "bad"})
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid cookie: got %d, want 401", rec.Code)
	}
}

func TestGuardTokenWiring(t *testing.T) {
	oldBuild, oldToken := serverBuild, serverToken
	t.Cleanup(func() {
		serverBuild, serverToken = oldBuild, oldToken
	})
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Server build with non-empty serverToken activates token auth through Guard().
	serverBuild, serverToken = true, "wiring-test-token"
	h := Guard(okHandler)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("server build without token: got %d, want 401", rec.Code)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:34115/?token=wiring-test-token", nil))
	if rec.Code != http.StatusFound || len(rec.Result().Cookies()) != 1 {
		t.Fatalf("server build token exchange: got %d with %d cookies, want 302 with 1 cookie", rec.Code, len(rec.Result().Cookies()))
	}

	req := httptest.NewRequest(http.MethodPost, "/wails/runtime", nil)
	req.Host = "127.0.0.1:34115"
	req.Header.Set("x-wails-client-id", "c1")
	req.Header.Set("Origin", "http://127.0.0.1:34115")
	req.AddCookie(rec.Result().Cookies()[0])
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("server build authenticated runtime call: got %d, want 200", rec.Code)
	}

	// Desktop build must not enable token auth even if serverToken is non-empty.
	serverBuild, serverToken = false, "wiring-test-token"
	h = Guard(okHandler)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("desktop build with token set: got %d, want 200", rec.Code)
	}

	// Server build without token does not wrap with token auth.
	serverBuild, serverToken = true, ""
	h = Guard(okHandler)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("server build with empty token: got %d, want 200", rec.Code)
	}
}

// Two remote windows share 127.0.0.1's cookie jar, so each port needs its own cookie.
func TestCookiePerPort(t *testing.T) {
	a := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:1/", nil)
	b := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:2/", nil)
	if cookieName(a) == cookieName(b) {
		t.Fatal(cookieName(a))
	}
}

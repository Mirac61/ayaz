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
		{"everything else", "/index.html", "localhost", "", "null", 200},
	} {
		serverBuild = strings.HasPrefix(c.name, "server build")
		r := httptest.NewRequest(http.MethodPost, c.path, nil)
		r.Host = c.host
		if c.header != "" {
			r.Header.Set(c.header, "x")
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

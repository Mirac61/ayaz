package app

import (
	"net/http"
	"net/url"
	"strings"
)

// Guard rejects binding calls and streams that did not come from the app's own page. The desktop build of Wails
// checks no sender, so a script in the HTML preview or in a browser tab could call every binding.
// A foreign frame cannot pass both checks: without CORS (no-cors, form, image) the engine drops the runtime's
// header, and a request that keeps it carries the frame's Origin.
func Guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var header string
		want := "" // any value, unless the route names one
		switch {
		case r.URL.Path == "/wails/runtime":
			header = "x-wails-client-id"
		case strings.HasPrefix(r.URL.Path, "/wails/stream/"):
			header = "x-wails-stream-session"
		case strings.HasPrefix(r.URL.Path, "/upload/"):
			// A custom header makes any cross-origin request a preflighted one; Origin keeps the sandboxed preview out.
			header, want = "x-ayaz-upload", "1"
		}
		if header != "" && (r.Header.Get(header) == "" || want != "" && r.Header.Get(header) != want || !ownOrigin(r)) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func ownOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	// Only the server build serves its page over the request's own host. In the desktop app "http://localhost"
	// would be somebody's dev server in a browser tab.
	return u.Scheme == "wails" || u.Hostname() == "wails.localhost" || (serverBuild && u.Host == r.Host)
}

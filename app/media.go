package app

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
)

const (
	mediaBackground      = "/media/background"
	mediaThemeBackground = "/media/theme-background"
)

// MediaMiddleware serves the start page's picture and the theme pictures by URL, so a 20 MB image reaches the page as
// a streamed response instead of one base64 string over the binding. Everything else goes on to next.
func MediaMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var key, dir string
		switch {
		case r.URL.Path == mediaBackground:
			key = "background"
		case r.URL.Path == mediaThemeBackground:
			// The id is a query value: a theme named "a/b" must not turn into a path. The key is a hash or a pack id.
			k, err := themeBackgroundKey(r.URL.Query().Get("id"))
			if err != nil {
				http.NotFound(w, r)
				return
			}
			key = k
		default:
			next.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var err error
		if dir, err = configDir(); err != nil {
			http.NotFound(w, r)
			return
		}
		if key != "background" {
			dir = filepath.Join(dir, "theme-backgrounds")
		}
		for _, ext := range backgroundExts {
			f, err := os.Open(filepath.Join(dir, key+ext))
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil {
				// The binding names the real problem (permissions); the page falls back to it on a 500.
				http.Error(w, "the picture can't be read", http.StatusInternalServerError)
				return
			}
			defer f.Close()
			st, err := f.Stat()
			if err != nil || !st.Mode().IsRegular() {
				continue
			}
			if st.Size() > maxBackground {
				http.Error(w, "the picture is larger than 20 MB", http.StatusRequestEntityTooLarge)
				return
			}
			w.Header().Set("Content-Type", backgroundTypes[ext])
			w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			// The picture can be swapped under the same URL; the modification time revalidates it cheaply.
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeContent(w, r, "", st.ModTime(), f)
			return
		}
		// HEAD only asks whether there is a picture (core/media.ts). The page logs a 404 as a console error, on every start.
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		http.NotFound(w, r)
	})
}

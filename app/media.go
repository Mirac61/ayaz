package app

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

const (
	mediaBackground      = "/media/background"
	mediaThemeBackground = "/media/theme-background/"
)

// MediaMiddleware serves the start page's picture and the theme pictures by URL, so a 20 MB image reaches the page as
// a streamed response instead of one base64 string over the binding. Everything else goes on to next.
func MediaMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var key, dir string
		switch {
		case r.URL.Path == mediaBackground:
			key = "background"
		case strings.HasPrefix(r.URL.Path, mediaThemeBackground):
			id := strings.TrimPrefix(r.URL.Path, mediaThemeBackground)
			k, err := themeBackgroundKey(id)
			if err != nil || strings.Contains(id, "/") {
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
			if err != nil {
				continue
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
		http.NotFound(w, r)
	})
}

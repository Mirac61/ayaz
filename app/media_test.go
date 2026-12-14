package app

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func serveMedia(t *testing.T, method, path string) *httptest.ResponseRecorder {
	t.Helper()
	h := MediaMiddleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) }))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, path, nil))
	return w
}

func TestMediaServesTheBackgroundsAsFiles(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	if got := serveMedia(t, "GET", "/media/background").Code; got != http.StatusNotFound {
		t.Errorf("no picture = %d, want 404", got)
	}
	os.WriteFile(filepath.Join(dir, "background.png"), []byte("png-bytes"), 0o644)
	os.MkdirAll(filepath.Join(dir, "theme-backgrounds"), 0o755)
	os.WriteFile(filepath.Join(dir, "theme-backgrounds", "dusk.webp"), []byte("webp-bytes"), 0o644)

	w := serveMedia(t, "GET", "/media/background")
	if w.Code != 200 || w.Body.String() != "png-bytes" || w.Header().Get("Content-Type") != "image/png" {
		t.Errorf("background = %d %q %q", w.Code, w.Body.String(), w.Header().Get("Content-Type"))
	}
	for k, want := range map[string]string{
		"X-Content-Type-Options":  "nosniff",
		"Cache-Control":           "no-cache",
		"Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'",
	} {
		if got := w.Header().Get(k); got != want {
			t.Errorf("%s = %q, want %q", k, got, want)
		}
	}
	if w := serveMedia(t, "HEAD", "/media/theme-background/dusk"); w.Code != 200 || w.Header().Get("Content-Type") != "image/webp" {
		t.Errorf("theme HEAD = %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	if got := serveMedia(t, "GET", "/media/theme-background/none").Code; got != http.StatusNotFound {
		t.Errorf("theme without picture = %d, want 404", got)
	}
}

func TestMediaRefusesWhatItShouldNotServe(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	os.WriteFile(filepath.Join(dir, "secret.png"), []byte("x"), 0o644)
	for _, c := range []struct {
		method, path string
		want         int
	}{
		{"GET", "/media/theme-background/../secret", 404},
		{"GET", "/media/theme-background/a/b", 404},
		{"GET", "/media/theme-background/", 404},
		{"POST", "/media/background", 405},
		{"GET", "/index.html", http.StatusTeapot},
	} {
		if got := serveMedia(t, c.method, c.path).Code; got != c.want {
			t.Errorf("%s %s = %d, want %d", c.method, c.path, got, c.want)
		}
	}
}

func TestMediaAnswers413ForAPictureOverTheLimit(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	f, err := os.Create(filepath.Join(dir, "background.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	f.Truncate(maxBackground + 1)
	f.Close()
	if got := serveMedia(t, "GET", "/media/background").Code; got != http.StatusRequestEntityTooLarge {
		t.Errorf("oversized picture = %d, want 413", got)
	}
}

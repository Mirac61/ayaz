package app

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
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
	// The page asks with HEAD whether there is a picture: a 404 there would be logged as an error in the console.
	for _, path := range []string{"/media/background", "/media/theme-background?id=none"} {
		if got := serveMedia(t, "HEAD", path).Code; got != http.StatusNoContent {
			t.Errorf("HEAD %s without picture = %d, want 204", path, got)
		}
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
	if w := serveMedia(t, "HEAD", "/media/theme-background?id=dusk"); w.Code != 200 || w.Header().Get("Content-Type") != "image/webp" {
		t.Errorf("theme HEAD = %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	if got := serveMedia(t, "GET", "/media/theme-background?id=none").Code; got != http.StatusNotFound {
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
		{"GET", "/media/theme-background?id=../secret", 404},
		{"GET", "/media/theme-background", 404},
		{"GET", "/media/theme-background/dusk", http.StatusTeapot},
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

// A theme named in settings.json can hold any text, also "a/b" or ".": the id is a query value, not a path.
func TestMediaServesThemesWithAnyName(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	if err := os.MkdirAll(filepath.Join(dir, "theme-backgrounds"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"My Theme", "a/b", ".", "../nord"} {
		key, err := themeBackgroundKey(id)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "theme-backgrounds", key+".png"), []byte("png:"+id), 0o644); err != nil {
			t.Fatal(err)
		}
		if w := serveMedia(t, "GET", "/media/theme-background?id="+url.QueryEscape(id)); w.Code != 200 || w.Body.String() != "png:"+id {
			t.Errorf("theme %q = %d %q", id, w.Code, w.Body.String())
		}
	}
}

func TestMediaSkipsADirectoryAndReportsAnUnreadableFile(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	if err := os.Mkdir(filepath.Join(dir, "background.png"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := serveMedia(t, "GET", "/media/background").Code; got != http.StatusNotFound {
		t.Errorf("a directory named like the picture = %d, want 404", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "background.jpg"), []byte("jpg-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if w := serveMedia(t, "GET", "/media/background"); w.Code != 200 || w.Body.String() != "jpg-bytes" {
		t.Errorf("the file after the directory = %d %q", w.Code, w.Body.String())
	}
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		return
	}
	if err := os.Chmod(filepath.Join(dir, "background.jpg"), 0); err != nil {
		t.Fatal(err)
	}
	if got := serveMedia(t, "GET", "/media/background").Code; got != http.StatusInternalServerError {
		t.Errorf("an unreadable picture = %d, want 500", got)
	}
}

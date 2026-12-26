package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// catalogServer serves an in-memory file tree and the index.json that names it, so an install talks to a real HTTP
// server without touching the network.
type catalogServer struct {
	files map[string][]byte
	index map[string]any
}

func newCatalogServer(t *testing.T) (*catalogServer, *httptest.Server) {
	t.Helper()
	s := &catalogServer{files: map[string][]byte{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/index.json" {
			_ = json.NewEncoder(w).Encode(s.index)
			return
		}
		body, ok := s.files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	t.Setenv("AYAZ_PACKS_URL", srv.URL+"/index.json")
	s.index = map[string]any{"version": 1}
	return s, srv
}

// add publishes one file and returns its catalogue entry.
func (s *catalogServer) add(srv *httptest.Server, path string, body []byte) PackFile {
	sum := sha256.Sum256(body)
	s.files[path] = body
	return PackFile{URL: srv.URL + path, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(body))}
}

func themeBody(id string) []byte {
	return []byte(`{"id":"` + id + `","name":"` + id + `","extends":"nord"}`)
}

func iconBody(id string) []byte {
	return []byte(`{"id":"` + id + `","name":"` + id + `","file":{"ts":["\ue628","#519aba"]}}`)
}

func TestPackCatalogListsBothKinds(t *testing.T) {
	s, srv := newCatalogServer(t)
	preview := s.add(srv, "/themes/nord/preview.png", []byte("png"))
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{
			"id": "nord", "name": "Nord", "version": "1.0.0", "author": "Tester", "description": "a theme",
			"theme": s.add(srv, "/themes/nord/theme.json", themeBody("nord")), "preview": preview,
		}},
		"icons": []any{map[string]any{
			"id": "devicons", "name": "Devicons", "version": "2.0.0",
			"icons": s.add(srv, "/icons/devicons/icons.json", iconBody("devicons")),
		}},
	}

	catalog, err := (ConfigService{}).PackCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Themes) != 1 || len(catalog.Icons) != 1 {
		t.Fatalf("catalogue = %d themes, %d icons; want 1 and 1", len(catalog.Themes), len(catalog.Icons))
	}
	theme := catalog.Themes[0]
	if theme.ID != "nord" || theme.Kind != "themes" || theme.Name != "Nord" || theme.Author != "Tester" {
		t.Fatalf("theme row = %+v", theme)
	}
	if theme.File.URL == "" || theme.File.SHA256 == "" || theme.File.Size == 0 {
		t.Fatalf("theme file = %+v", theme.File)
	}
	if theme.Preview == nil || theme.Preview.URL == "" {
		t.Fatalf("theme preview = %+v", theme.Preview)
	}
	if icon := catalog.Icons[0]; icon.ID != "devicons" || icon.Kind != "icons" || icon.Preview != nil {
		t.Fatalf("icon row = %+v", icon)
	}
}

func TestPackCatalogSkipsRowsWithoutFile(t *testing.T) {
	s, _ := newCatalogServer(t)
	s.index = map[string]any{
		"version":   1,
		"themes":    []any{map[string]any{"id": "broken", "name": "Broken"}},
		"icons":     []any{map[string]any{"id": "broken"}},
		"languages": []any{map[string]any{"id": "broken"}},
	}
	catalog, err := (ConfigService{}).PackCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Themes) != 0 || len(catalog.Icons) != 0 || len(catalog.Languages) != 0 {
		t.Fatalf("catalogue kept rows without a file: %+v", catalog)
	}
}

func TestPackCatalogReportsServerErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)
	t.Setenv("AYAZ_PACKS_URL", srv.URL+"/index.json")
	if _, err := (ConfigService{}).PackCatalog(); err == nil {
		t.Fatal("PackCatalog accepted a 500")
	}
}

func TestInstallPackWritesThemeAndPreview(t *testing.T) {
	dir := packDir(t)
	s, srv := newCatalogServer(t)
	preview := []byte("png bytes")
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{
			"id": "nord", "name": "Nord",
			"theme":   s.add(srv, "/themes/nord/theme.json", themeBody("nord")),
			"preview": s.add(srv, "/themes/nord/preview.png", preview),
		}},
	}

	if err := (ConfigService{}).InstallPack("themes", "nord"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(dir, "themes", "nord", "theme.json"))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(themeBody("nord")) {
		t.Fatalf("theme.json = %q", got)
	}
	img, err := os.ReadFile(filepath.Join(dir, "themes", "nord", "preview.png"))
	if err != nil || string(img) != string(preview) {
		t.Fatalf("preview = %q, %v", img, err)
	}
}

func TestInstallPackWritesIconPack(t *testing.T) {
	dir := packDir(t)
	s, srv := newCatalogServer(t)
	s.index = map[string]any{
		"version": 1,
		"icons":   []any{map[string]any{"id": "devicons", "name": "Devicons", "icons": s.add(srv, "/icons/devicons/icons.json", iconBody("devicons"))}},
	}
	if err := (ConfigService{}).InstallPack("icons", "devicons"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "icons", "devicons", "icons.json")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "icons", "devicons", "preview.png")); !os.IsNotExist(err) {
		t.Fatalf("a pack without a preview grew one: %v", err)
	}
}

func TestInstallPackKeepsTheOldPackWhenTheHashIsWrong(t *testing.T) {
	dir := packDir(t)
	writePack(t, dir, "nord", `{"id":"nord","name":"old"}`)
	s, srv := newCatalogServer(t)
	entry := s.add(srv, "/themes/nord/theme.json", themeBody("nord"))
	entry.SHA256 = strings.Repeat("0", 64) // the bytes arrive, the digest does not match
	s.index = map[string]any{
		"version": 1,
		"themes":  []any{map[string]any{"id": "nord", "name": "Nord", "theme": entry}},
	}

	if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
		t.Fatal("InstallPack accepted a wrong sha256")
	}
	got, err := os.ReadFile(filepath.Join(dir, "themes", "nord", "theme.json"))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != `{"id":"nord","name":"old"}` {
		t.Fatalf("the old pack was touched: %q", got)
	}
}

func TestInstallPackReplacesAPackWithAReadOnlySubfolder(t *testing.T) {
	dir := packDir(t)
	writePack(t, dir, "nord", `{"id":"nord","name":"old"}`)
	// A file in a read-only nested folder makes os.RemoveAll delete theme.json and then fail, which used to leave the old
	// pack damaged. Moving the folder aside first does not care.
	assets := filepath.Join(dir, "themes", "nord", "assets")
	if err := os.MkdirAll(assets, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assets, "kept.png"), []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(assets, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(assets, 0o755) })
	s, srv := newCatalogServer(t)
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{
			"id": "nord", "name": "Nord", "theme": s.add(srv, "/themes/nord/theme.json", themeBody("nord")),
		}},
	}

	if err := (ConfigService{}).InstallPack("themes", "nord"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(dir, "themes", "nord", "theme.json"))
	if err != nil || string(got) != string(themeBody("nord")) {
		t.Fatalf("theme.json = %q, %v", got, err)
	}
	if _, err := os.Stat(assets); !os.IsNotExist(err) {
		t.Fatalf("the old asset folder is still there: %v", err)
	}
}

func TestInstallPackRejectsASizeThatDoesNotMatch(t *testing.T) {
	dir := packDir(t)
	s, srv := newCatalogServer(t)
	entry := s.add(srv, "/themes/nord/theme.json", themeBody("nord"))
	entry.Size += 10
	s.index = map[string]any{
		"version": 1,
		"themes":  []any{map[string]any{"id": "nord", "name": "Nord", "theme": entry}},
	}
	if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
		t.Fatal("InstallPack accepted a size that does not match")
	}
	if _, err := os.Stat(filepath.Join(dir, "themes", "nord")); !os.IsNotExist(err) {
		t.Fatalf("a rejected install wrote a folder: %v", err)
	}
}

func TestInstallPackRejectsAnIDThatIsNotTheFolder(t *testing.T) {
	dir := packDir(t)
	s, srv := newCatalogServer(t)
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{
			"id":    "nord",
			"name":  "Nord",
			"theme": s.add(srv, "/themes/nord/theme.json", themeBody("other")),
		}},
	}
	if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
		t.Fatal("InstallPack accepted a pack whose id is not the folder")
	}
	if _, err := os.Stat(filepath.Join(dir, "themes", "nord")); !os.IsNotExist(err) {
		t.Fatalf("a rejected install wrote a folder: %v", err)
	}
}

func TestInstallPackRejectsUnknownIDs(t *testing.T) {
	packDir(t)
	newCatalogServer(t)
	for _, tc := range []struct{ kind, id string }{
		{"themes", "missing"},
		{"themes", "../etc"},
		{"fonts", "nord"},
	} {
		if err := (ConfigService{}).InstallPack(tc.kind, tc.id); err == nil {
			t.Fatalf("InstallPack(%q, %q) accepted", tc.kind, tc.id)
		}
	}
}

func TestInstallPackRejectsBrokenJSON(t *testing.T) {
	dir := packDir(t)
	s, srv := newCatalogServer(t)
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{
			"id":    "nord",
			"name":  "Nord",
			"theme": s.add(srv, "/themes/nord/theme.json", []byte("{not json")),
		}},
	}
	if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
		t.Fatal("InstallPack accepted broken JSON")
	}
	if _, err := os.Stat(filepath.Join(dir, "themes", "nord")); !os.IsNotExist(err) {
		t.Fatalf("a rejected install wrote a folder: %v", err)
	}
}

func TestInstallPackReportsADownloadThatIsNotThere(t *testing.T) {
	packDir(t)
	s, srv := newCatalogServer(t)
	sum := sha256.Sum256(themeBody("nord"))
	s.index = map[string]any{
		"version": 1,
		"themes": []any{map[string]any{"id": "nord", "name": "Nord", "theme": PackFile{
			URL: srv.URL + "/missing/theme.json", SHA256: hex.EncodeToString(sum[:]), Size: int64(len(themeBody("nord"))),
		}}},
	}
	if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
		t.Fatal("InstallPack accepted a 404")
	}
	var fmtErr string
	err := (ConfigService{}).InstallPack("themes", "nord")
	fmtErr = fmt.Sprint(err)
	if !strings.Contains(fmtErr, "404") {
		t.Fatalf("error = %q; want the HTTP status", fmtErr)
	}
}

func TestInstallPackKeepsTheOldPackWhenTheSwapFails(t *testing.T) {
	for _, restores := range []bool{true, false} {
		dir := packDir(t)
		writePack(t, dir, "nord", `{"id":"nord","name":"old"}`)
		s, srv := newCatalogServer(t)
		s.index = map[string]any{
			"version": 1,
			"themes": []any{map[string]any{
				"id": "nord", "name": "Nord", "theme": s.add(srv, "/themes/nord/theme.json", themeBody("nord")),
			}},
		}
		calls := 0
		renamePack = func(from, to string) error {
			calls++
			if calls == 1 || !restores {
				return errors.New("disk full")
			}
			return os.Rename(from, to)
		}
		t.Cleanup(func() { renamePack = os.Rename })

		if err := (ConfigService{}).InstallPack("themes", "nord"); err == nil {
			t.Fatal("the install succeeded")
		}
		pattern := filepath.Join(dir, "themes", "nord", "theme.json")
		if !restores {
			pattern = filepath.Join(dir, "themes", ".old-nord-*", "nord", "theme.json")
		}
		kept, _ := filepath.Glob(pattern)
		if len(kept) != 1 {
			t.Fatalf("restores=%v: the old pack is gone", restores)
		}
	}
}

func TestPluginReadme(t *testing.T) {
	s, srv := newCatalogServer(t)
	plugin := s.add(srv, "/plugins/a/a.wasm", []byte("wasm"))
	readme := s.add(srv, "/plugins/a/README.md", []byte("# A"))
	s.index = map[string]any{"version": 1, "plugins": []any{
		map[string]any{"id": "a", "name": "A", "version": "1.0.0", "plugin": plugin, "readme": readme},
		map[string]any{"id": "b", "name": "B", "version": "1.0.0", "plugin": plugin},
	}}

	if got, err := (ConfigService{}).PluginReadme("a"); err != nil || got != "# A" {
		t.Fatalf("readme = %q, %v", got, err)
	}
	if _, err := (ConfigService{}).PluginReadme("b"); err == nil {
		t.Fatal("a plugin without a readme must be an error")
	}
	s.files["/plugins/a/README.md"] = []byte("# B") // swapped after the catalogue was written
	if _, err := (ConfigService{}).PluginReadme("a"); err == nil {
		t.Fatal("a readme that does not match its sha256 must be rejected")
	}
}

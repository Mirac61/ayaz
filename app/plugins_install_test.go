package app

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInstallPlugin(t *testing.T) {
	config := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", config)
	var id, body, sum string
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/plugin.wasm" {
			_, _ = w.Write([]byte(body))
			return
		}
		_, _ = fmt.Fprintf(w, `{"version":1,"plugins":[{"id":%q,"name":"N","version":"1","plugin":{"url":%q,"sha256":%q,"size":%d}}]}`,
			id, srv.URL+"/plugin.wasm", sum, len(body))
	}))
	defer srv.Close()
	t.Setenv("AYAZ_PACKS_URL", srv.URL+"/index.json")

	serve := func(name, content string) {
		h := sha256.Sum256([]byte(content))
		id, body, sum = name, content, hex.EncodeToString(h[:])
	}
	dir := filepath.Join(config, "plugins")
	only := func(want string) {
		t.Helper()
		entries, err := os.ReadDir(dir)
		got, readErr := os.ReadFile(filepath.Join(dir, "words.wasm"))
		if err != nil || readErr != nil || len(entries) != 1 || string(got) != want {
			t.Fatalf("folder %v holds %q, want only %q (%v, %v)", entries, got, want, err, readErr)
		}
	}
	install := func() error { return ConfigService{}.InstallPlugin(id, sum) }

	serve("words", "one")
	if err := install(); err != nil {
		t.Fatal(err)
	}
	only("one")
	if sums, err := (ConfigService{}).PluginSums(); err != nil || sums["words"] != sum {
		t.Fatalf("sums %v, %v", sums, err)
	}

	before, err := os.Stat(filepath.Join(dir, "words.wasm"))
	if err != nil {
		t.Fatal(err)
	}
	serve("words", "two")
	if err := install(); err != nil {
		t.Fatal(err)
	}
	only("two")
	// swapped in by a rename: writing into the old file could leave half a plugin behind
	if after, err := os.Stat(filepath.Join(dir, "words.wasm")); err != nil || os.SameFile(before, after) {
		t.Fatalf("the update wrote into the old file (%v)", err)
	}

	// the catalogue changed after the confirmation: the confirmed sha256 no longer names the offered file
	confirmed := sum
	serve("words", "three")
	if err := (ConfigService{}).InstallPlugin(id, confirmed); err == nil || !strings.Contains(err.Error(), "confirmation") {
		t.Fatalf("changed catalogue: %v", err)
	}
	only("two")

	// without a confirmed sha256 nothing is installed
	if err := (ConfigService{}).InstallPlugin(id, ""); err == nil || !strings.Contains(err.Error(), "confirmation") {
		t.Fatalf("missing sha256: %v", err)
	}
	only("two")

	// the old door is closed: InstallPack no longer installs plugins behind the confirmation
	if err := (ConfigService{}).InstallPack("plugins", id); err == nil || !strings.Contains(err.Error(), "InstallPlugin") {
		t.Fatalf("InstallPack still installs plugins: %v", err)
	}
	only("two")

	serve("words", strings.Repeat("x", maxPackBytes+1))
	if err := install(); err == nil || !strings.Contains(err.Error(), "larger than 4 MB") {
		t.Fatalf("too large: %v", err)
	}
	only("two")

	// a pack id that is no plugin name: List would never show the file
	serve("-words", "four")
	if err := install(); err == nil || !strings.Contains(err.Error(), "invalid plugin name") {
		t.Fatalf("bad name: %v", err)
	}
	only("two")
}

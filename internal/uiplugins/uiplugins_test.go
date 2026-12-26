package uiplugins

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, dir, id string, permissions []string, files map[string]string) {
	t.Helper()
	m := Manifest{ID: id, Name: id, Version: "1", Permissions: permissions, Files: map[string]string{}}
	if err := os.MkdirAll(filepath.Join(dir, id), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		m.Files[name] = sum([]byte(text))
		if err := os.WriteFile(filepath.Join(dir, id, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, id, ManifestName), b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestLoad(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "good", []string{"editor:read"}, map[string]string{"main.js": "ayaz.status('x')", "style.css": ".tab { color: red }"})
	p := Load(dir, "good")
	if p.Error != "" || p.JS == "" || p.CSS == "" || p.Hash == "" {
		t.Fatalf("%+v", p)
	}

	if err := os.WriteFile(filepath.Join(dir, "good", "main.js"), []byte("changed"), 0o600); err != nil {
		t.Fatal(err)
	}
	if p := Load(dir, "good"); p.Error == "" || p.JS != "" {
		t.Fatalf("a changed file was taken: %+v", p)
	}

	for i, css := range []string{"a{background:url(x)}", "@import 'x';", `a{background:u\72l(x)}`, "a{background:IMAGE-SET('x' 1x)}"} {
		write(t, dir, "css", nil, map[string]string{"style.css": css})
		if Load(dir, "css").Error == "" {
			t.Fatalf("css %d was taken: %s", i, css)
		}
	}
	write(t, dir, "rights", []string{"shell"}, map[string]string{"main.js": "1"})
	if Load(dir, "rights").Error == "" {
		t.Fatal("unknown permission taken")
	}
	write(t, dir, "other", nil, map[string]string{"evil.sh": "1"})
	if Load(dir, "other").Error == "" {
		t.Fatal("another file taken")
	}

	outside := filepath.Join(t.TempDir(), "main.js")
	if err := os.WriteFile(outside, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	write(t, dir, "link", nil, map[string]string{"main.js": "secret"})
	if err := os.Remove(filepath.Join(dir, "link", "main.js")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link", "main.js")); err != nil {
		t.Skip("no symlinks here:", err)
	}
	if Load(dir, "link").Error == "" {
		t.Fatal("a link out of the folder was followed")
	}
}

// The example is what authors copy: it must load as it is in the repository.
func TestExample(t *testing.T) {
	if p := Load("../../examples/ui-plugins", "word-count"); p.Error != "" {
		t.Fatal(p.Error)
	}
}

func TestManifestText(t *testing.T) {
	for _, version := range []string{strings.Repeat("1", 33), "1\u202e", "1\n", "   "} {
		raw, _ := json.Marshal(Manifest{ID: "a", Name: "A", Version: version, Files: map[string]string{"main.js": ""}})
		if _, err := ParseManifest("a", raw); err == nil {
			t.Errorf("version %q accepted", version)
		}
	}
	huge, _ := json.Marshal(Manifest{ID: "a", Name: "A", Version: "1", Description: strings.Repeat("x", maxManifest), Files: map[string]string{"main.js": ""}})
	if _, err := ParseManifest("a", huge); err == nil {
		t.Error("oversize manifest accepted")
	}
}

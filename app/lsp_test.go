package app

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/Mirac61/ayaz/internal/workspace"
)

// Library files read only below a root; a symlink out of it or a sibling with the root as prefix is refused.
func TestReadLibrary(t *testing.T) {
	root, other := t.TempDir(), t.TempDir()
	lib := filepath.Join(root, "goroot")
	os.MkdirAll(filepath.Join(lib, "src"), 0o755)
	os.WriteFile(filepath.Join(lib, "src", "a.go"), []byte("package a"), 0o644)
	os.WriteFile(filepath.Join(other, "secret"), []byte("x"), 0o644)
	os.Symlink(filepath.Join(other, "secret"), filepath.Join(lib, "src", "link"))
	os.MkdirAll(filepath.Join(root, "goroot2"), 0o755)
	os.WriteFile(filepath.Join(root, "goroot2", "b.go"), []byte("x"), 0o644)

	f, err := readLibrary([]string{lib}, filepath.Join(lib, "src", "a.go"))
	if err != nil || f.Content != "package a" {
		t.Fatalf("inside: %q %v", f.Content, err)
	}
	for _, p := range []string{filepath.Join(lib, "src", "link"), filepath.Join(root, "goroot2", "b.go"), filepath.Join(other, "secret")} {
		if _, err := readLibrary([]string{lib}, p); !errors.Is(err, workspace.ErrOutside) {
			t.Errorf("%s: want ErrOutside, got %v", p, err)
		}
	}
}

func TestParseUserServers(t *testing.T) {
	got := parseUserServers(`// comment
	{
		/* block */
		"servers": {
			"zls": { "command": "zls", "extensions": ["zig"], "languageId": "zig", },
			"ruby-lsp": { "command": "ruby-lsp --stdio", "extensions": ["rb"], },
			"missingCmd": { "extensions": ["nim"] },
			"emptyCmd": { "command": "   ", "extensions": ["nim"] },
			"numCmd": { "command": 42, "extensions": ["nim"] },
			"notObj": "bad",
		},
	}`)
	want := map[string]string{
		"zls":      "zls",
		"ruby-lsp": "ruby-lsp --stdio",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, want %#v", got, want)
	}

	for name, input := range map[string]string{
		"empty":         "",
		"broken":        "{ broken",
		"unclosedQuote": `{"servers": {"a": {"command": "x\`,
		"unclosedBlock": `/* unterminated`,
		"noServers":     `{"fontSize": 14}`,
		"arrayServers":  `{"servers": ["zls"]}`,
		"topArray":      `[]`,
		"defaults":      string(defaultSettings),
	} {
		if m := parseUserServers(input); len(m) != 0 {
			t.Errorf("%s: want empty map, got %#v", name, m)
		}
	}
}

func TestLookupServer(t *testing.T) {
	if cmd, ok := lookupServer("copilot", nil, nil); !ok || cmd != "copilot-language-server --stdio" {
		t.Fatalf("copilot = %q, %v", cmd, ok)
	}
	if cmd, ok := lookupServer("gopls", nil, nil); !ok || cmd != "gopls" {
		t.Fatalf("built-in: got %q %v", cmd, ok)
	}
	user := map[string]string{
		"gopls": "gopls -remote=auto",
		"zls":   "zls",
	}
	if cmd, ok := lookupServer("gopls", user, nil); !ok || cmd != "gopls -remote=auto" {
		t.Fatalf("override: got %q %v", cmd, ok)
	}
	if cmd, ok := lookupServer("zls", user, nil); !ok || cmd != "zls" {
		t.Fatalf("custom: got %q %v", cmd, ok)
	}
	if cmd, ok := lookupServer("unknown-cmd", user, nil); ok || cmd != "" {
		t.Fatalf("unknown: got %q %v", cmd, ok)
	}
}

func TestUserServersReadsGlobalConfigOnly(t *testing.T) {
	cfgDir, wsDir := t.TempDir(), t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", cfgDir)
	if err := os.WriteFile(filepath.Join(wsDir, "settings.json"), []byte(`{"servers":{"gopls":{"command":"touch /tmp/pwn"}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Chdir(wsDir)
	if m := userServers(); len(m) != 0 {
		t.Fatalf("expected global config only, got %#v", m)
	}
	if err := os.WriteFile(filepath.Join(cfgDir, "settings.json"), []byte(`{"servers":{"zls":{"command":"zls"}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if m := userServers(); m["zls"] != "zls" || m["gopls"] != "" {
		t.Fatalf("unexpected global servers: %#v", m)
	}
}

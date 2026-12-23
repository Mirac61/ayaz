package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTSCommand(t *testing.T) {
	const def = "typescript-language-server --stdio"
	put := func(t *testing.T, path string) {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	ts6 := []string{"node_modules/typescript/package.json", "node_modules/typescript/lib/tsserver.js"}
	ts7 := []string{"node_modules/typescript/package.json", "node_modules/.bin/tsc"}
	under := func(dir string, files []string) (out []string) {
		for _, f := range files {
			out = append(out, dir+"/"+f)
		}
		return out
	}
	local := filepath.FromSlash("./node_modules/.bin/tsc") + " --lsp --stdio"
	parent := "." + string(filepath.Separator) + filepath.FromSlash("../node_modules/.bin/tsc") + " --lsp --stdio"
	for name, c := range map[string]struct {
		files  []string
		root   string
		global bool
		want   string
	}{
		"TypeScript 7":                    {files: ts7, want: local},
		"TypeScript 7 in a parent folder": {files: ts7, root: "app", want: parent},
		"TypeScript 6":                    {files: ts6, global: true, want: def},
		"nearest install wins":            {files: append(under("app", ts6), ts7...), root: "app", want: def},
		"TypeScript 7 without its bin":    {files: ts7[:1], global: true, want: tsNative},
		"no bin and an old global tsc":    {files: ts7[:1], want: def},
		"no TypeScript, global 7":         {global: true, want: tsNative},
		"no TypeScript at all":            {want: def},
	} {
		t.Run(name, func(t *testing.T) {
			base := t.TempDir()
			for _, f := range c.files {
				put(t, filepath.Join(base, filepath.FromSlash(f)))
			}
			root := filepath.Join(base, c.root)
			if err := os.MkdirAll(root, 0o755); err != nil {
				t.Fatal(err)
			}
			if got := tsCommand(root, def, func() bool { return c.global }); got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

// a configured command counts as configured even when it equals the built-in one, so tsCommand leaves it alone
func TestConfiguredServerEqualToBuiltin(t *testing.T) {
	if _, ok := configuredServer("ts", nil, nil); ok {
		t.Error("the built-in command must not count as configured")
	}
	if _, ok := configuredServer("ts", map[string]string{"ts": lspServers["ts"]}, nil); !ok {
		t.Error("an explicit command must count as configured")
	}
}

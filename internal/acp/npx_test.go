package acp

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestNpxCommand(t *testing.T) {
	cases := []struct {
		in, spec, rest string
		ok             bool
	}{
		{"npx -y @agentclientprotocol/claude-agent-acp", "@agentclientprotocol/claude-agent-acp", "", true},
		{"npx --yes some-agent@1.2.0 --acp  --verbose", "some-agent@1.2.0", "--acp  --verbose", true},
		// without -y npx may ask before installing: left alone
		{"npx some-agent", "", "", false},
		{"npx -y -p a b", "", "", false},
		{"npx -y github:me/agent", "", "", false},
		{"npx -y ./agent", "", "", false},
		{"npx -y agent@^1.2", "", "", false},
		{"opencode acp", "", "", false},
		{"npx -y", "", "", false},
		// the spec also occurs inside "npx" or the flag: rest starts after it
		{"npx -y n lts", "n", "lts", true},
		{"npx --yes yes now", "yes", "now", true},
	}
	for _, c := range cases {
		spec, rest, ok := npxCommand(c.in)
		if spec != c.spec || rest != c.rest || ok != c.ok {
			t.Errorf("npxCommand(%q) = %q, %q, %v; want %q, %q, %v", c.in, spec, rest, ok, c.spec, c.rest, c.ok)
		}
	}
	if got := pkgName("@scope/name@1.2"); got != "@scope/name" {
		t.Errorf("pkgName = %q", got)
	}
	if got := pkgName("@scope/name"); got != "@scope/name" {
		t.Errorf("pkgName = %q", got)
	}
	if got := pkgName("name@latest"); got != "name" {
		t.Errorf("pkgName = %q", got)
	}
}

// writePkg lays out <nm>/<pkg>/package.json with the given bin field and the script files it names.
func writePkg(t *testing.T, nm, pkg, bin string, scripts ...string) string {
	t.Helper()
	root := filepath.Join(nm, filepath.FromSlash(pkg))
	for _, s := range append([]string{"package.json"}, scripts...) {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(root, s)), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"name":"`+pkg+`","bin":`+bin+`}`), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, s := range scripts {
		if err := os.WriteFile(filepath.Join(root, s), []byte("#!/usr/bin/env node\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(nm, ".bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestBinScript(t *testing.T) {
	tmp := t.TempDir()
	npxNM := filepath.Join(tmp, "_npx", "abc", "node_modules")
	root := writePkg(t, npxNM, "@acp/claude-agent", `{"claude-agent":"dist/index.js","other":"dist/other.js"}`, "dist/index.js", "dist/other.js")
	single := writePkg(t, filepath.Join(tmp, "single", "node_modules"), "tool", `{"tool-cli":"cli.js"}`, "cli.js")
	plain := writePkg(t, filepath.Join(tmp, "plain", "node_modules"), "plain", `"bin/run.js"`, "bin/run.js")
	writePkg(t, filepath.Join(tmp, "broken", "node_modules"), "broken", `"missing.js"`)
	path := func(dirs ...string) string { return strings.Join(dirs, string(os.PathListSeparator)) }
	bin := func(nm string) string { return filepath.Join(nm, ".bin") }

	cases := []struct {
		name, path, pkg, want string
	}{
		{"named like the package", path(tmp, bin(npxNM)), "@acp/claude-agent", filepath.Join(root, "dist", "index.js")},
		{"the only bin", path(bin(filepath.Join(tmp, "single", "node_modules"))), "tool", filepath.Join(single, "cli.js")},
		{"a string bin", path(bin(filepath.Join(tmp, "plain", "node_modules"))), "plain", filepath.Join(plain, "bin", "run.js")},
		{"script missing", path(bin(filepath.Join(tmp, "broken", "node_modules"))), "broken", ""},
		{"not on PATH", path(tmp), "@acp/claude-agent", ""},
		{"empty PATH", "", "plain", ""},
	}
	for _, c := range cases {
		if got := binScript(c.path, c.pkg); got != c.want {
			t.Errorf("%s: binScript = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestQuotePath(t *testing.T) {
	if runtime.GOOS == "windows" {
		if q, ok := quotePath(`C:\Users\Jo Doe\index.js`); !ok || q != `"C:\Users\Jo Doe\index.js"` {
			t.Errorf("quotePath = %q, %v", q, ok)
		}
		if _, ok := quotePath(`C:\Users\%USER%\index.js`); ok {
			t.Error("a path with % must not be rewritten")
		}
		return
	}
	if _, ok := quotePath(`/Users/a\b/index.js`); ok {
		t.Error("a path with a backslash must not be rewritten")
	}
	if q, ok := quotePath("/Users/jo doe/index.js"); !ok || q != "'/Users/jo doe/index.js'" {
		t.Errorf("quotePath = %q, %v", q, ok)
	}
	if _, ok := quotePath("/Users/o'brien/index.js"); ok {
		t.Error("a path with a single quote must not be rewritten")
	}
}

// A fake npx prints the PATH npx would give its child, for exactly the lookup Direct asks for; Direct must end up at
// the package's script.
func TestDirect(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake npx is a shell script")
	}
	ctx := context.Background()
	tmp := t.TempDir()
	nm := filepath.Join(tmp, "cache", "node_modules")
	root := writePkg(t, nm, directPackage, `{"claude-agent-acp":"dist/index.js"}`, "dist/index.js")
	bindir := filepath.Join(tmp, "bin")
	if err := os.MkdirAll(bindir, 0o755); err != nil {
		t.Fatal(err)
	}
	npx := func(script string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(bindir, "npx"), []byte("#!/bin/sh\n"+script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	npx(`[ "$*" = "-y -p ` + directPackage + ` node -p process.env.PATH" ] || exit 1
echo 'a greeting from the profile'
echo '` + filepath.Join(nm, ".bin") + `:/usr/bin'
`)
	t.Setenv("PATH", bindir+":/usr/bin:/bin")

	want := "node '" + filepath.Join(root, "dist", "index.js") + "' --acp"
	if got := Direct(ctx, tmp, "/bin/sh", "npx -y "+directPackage+" --acp"); got != want {
		t.Errorf("Direct = %q, want %q", got, want)
	}
	// other packages keep npx, and so does a command that isn't npx
	for _, c := range []string{"npx -y some-agent --acp", "opencode acp"} {
		if got := Direct(ctx, tmp, "/bin/sh", c); got != c {
			t.Errorf("Direct(%q) = %q", c, got)
		}
	}
	npx("exit 1\n")
	if got := Direct(ctx, tmp, "/bin/sh", "npx -y "+directPackage); got != "npx -y "+directPackage {
		t.Errorf("a failing npx: Direct = %q", got)
	}
	// a lookup still downloading ends with the stream
	npx("sleep 30\n")
	cctx, cancel := context.WithCancel(ctx)
	time.AfterFunc(200*time.Millisecond, cancel)
	start := time.Now()
	if got := Direct(cctx, tmp, "/bin/sh", "npx -y "+directPackage); got != "npx -y "+directPackage {
		t.Errorf("a cancelled lookup: Direct = %q", got)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Errorf("a cancelled lookup took %v", d)
	}
}

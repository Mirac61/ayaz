package plugins

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func build(t *testing.T, dir, name string) {
	t.Helper()
	cmd := exec.Command("go", "build", "-o", filepath.Join(dir, name+".wasm"), ".")
	cmd.Dir = filepath.Join("..", "..", "examples", "plugins", name)
	cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build %s: %v\n%s", name, err, out)
	}
}

func TestPlugins(t *testing.T) {
	ctx, dir := context.Background(), t.TempDir()
	for _, n := range []string{"wordcount", "sortlines", "loop", "fail", "probe"} {
		build(t, dir, n)
	}

	names, err := List(dir)
	if err != nil || !slices.Equal(names, []string{"fail", "loop", "probe", "sortlines", "wordcount"}) {
		t.Fatalf("List = %v, %v", names, err)
	}
	if got, err := Run(ctx, dir, "wordcount", "", "eins zwei  drei\n", nil); err != nil || got != (Result{Text: "3 words"}) {
		t.Fatalf("wordcount = %+v, %v", got, err)
	}
	for range 2 { // the second run comes from the compilation cache
		if got, err := Run(ctx, dir, "sortlines", "", "b\na\n", nil); err != nil || got != (Result{Text: "a\nb\n", Replace: true}) {
			t.Fatalf("sortlines = %+v, %v", got, err)
		}
	}
	if _, err := Run(ctx, dir, "loop", "", "", nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("an endless plugin must time out")
	}
	if got, err := Run(ctx, dir, "fail", "", "keep me", nil); err == nil || !strings.Contains(err.Error(), "no luck") {
		t.Fatalf("a failing plugin must be an error with its message, got %+v, %v", got, err)
	}
	// An endless start section: (module (func loop br 0 end) (start 0))
	start := []byte("\x00asm\x01\x00\x00\x00\x01\x04\x01\x60\x00\x00\x03\x02\x01\x00\x08\x01\x00\x0a\x09\x01\x07\x00\x03\x40\x0c\x00\x0b\x0b")
	if err := os.WriteFile(filepath.Join(dir, "start.wasm"), start, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(ctx, dir, "start", "", "", nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("an endless start section must time out")
	}

	secret := filepath.Join(dir, "secret")
	if err := os.WriteFile(secret, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := Run(ctx, dir, "probe", "", secret, nil); err != nil || got != (Result{Text: "nothing reachable"}) {
		t.Fatalf("probe = %+v, %v", got, err)
	}
	if got, err := Run(ctx, dir, "probe", "", "memory", nil); err == nil {
		t.Fatalf("256 MiB must not fit, got %+v", got)
	}
	if got, err := Run(ctx, dir, "probe", "", "flood", nil); err == nil || got.Replace {
		t.Fatalf("a cut-off answer must not replace the text, got %d bytes, %v", len(got.Text), err)
	}
	if got, err := Run(ctx, dir, "probe", "", "silent", nil); err != nil || got != (Result{}) {
		t.Fatalf("no output must not replace the text, got %+v, %v", got, err)
	}
	if _, err := Run(ctx, dir, "probe", "", strings.Repeat("x", maxText+1), nil); err == nil || !strings.Contains(err.Error(), "text too large") {
		t.Fatalf("input over 4 MB: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "huge.wasm"), make([]byte, maxWasm+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(ctx, dir, "huge", "", "", nil); err == nil || !strings.Contains(err.Error(), "file too large") {
		t.Fatalf("file over 16 MB: %v", err)
	}
	if _, err := Run(ctx, dir, "../wordcount", "", "", nil); err == nil {
		t.Fatal("a path as name must be rejected")
	}
}

func TestRemove(t *testing.T) {
	dir := t.TempDir()
	keep, gone := filepath.Join(dir, "keep.wasm"), filepath.Join(dir, "gone.wasm")
	for _, f := range []string{keep, gone} {
		if err := os.WriteFile(f, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := Remove(dir, "gone"); err != nil {
		t.Fatal(err)
	}
	if err := Remove(dir, "gone"); err != nil {
		t.Fatalf("a missing plugin is not an error: %v", err)
	}
	if err := Remove(filepath.Join(dir, "sub"), "../keep"); err == nil {
		t.Fatal("a path as name must be rejected")
	}
	if names, err := List(dir); err != nil || !slices.Equal(names, []string{"keep"}) {
		t.Fatalf("List = %v, %v", names, err)
	}
}

func TestManifestAndRead(t *testing.T) {
	ctx, dir := context.Background(), t.TempDir()
	build(t, dir, "todos")
	build(t, dir, "sortlines")
	if m := Describe(ctx, dir, "sortlines"); len(m.Commands) != 0 || m.Read {
		t.Fatalf("a plugin without a manifest got one: %+v", m)
	}
	m := Describe(ctx, dir, "todos")
	if !m.Read || len(m.Commands) != 1 || m.Commands[0].ID != "list" {
		t.Fatalf("manifest: %+v", m)
	}

	root, outside := t.TempDir(), t.TempDir()
	for file, text := range map[string]string{filepath.Join(root, "a.go"): "// TODO inside\n", filepath.Join(outside, "b.go"): "// TODO outside\n"} {
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(outside, "b.go"), filepath.Join(root, "link.go")); err != nil {
		t.Skip("no symlinks here:", err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "linkdir")); err != nil {
		t.Fatal(err)
	}
	allow := false
	project := &Project{Root: root, Allowed: func(string) bool { return allow }}
	res, err := Run(ctx, dir, "todos", "list", "", project)
	if err != nil || !res.NeedsRead || res.Sum == "" {
		t.Fatalf("ran without consent: %+v %v", res, err)
	}
	allow = true
	res, err = Run(ctx, dir, "todos", "list", "", project)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.Text, "TODO inside") || strings.Contains(res.Text, "outside") || res.Replace {
		t.Fatalf("answer: %+v", res)
	}
}

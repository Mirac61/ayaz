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
	if got, err := Run(ctx, dir, "wordcount", "eins zwei  drei\n"); err != nil || got != (Result{Text: "3 words"}) {
		t.Fatalf("wordcount = %+v, %v", got, err)
	}
	for range 2 { // the second run comes from the compilation cache
		if got, err := Run(ctx, dir, "sortlines", "b\na\n"); err != nil || got != (Result{Text: "a\nb\n", Replace: true}) {
			t.Fatalf("sortlines = %+v, %v", got, err)
		}
	}
	if _, err := Run(ctx, dir, "loop", ""); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("an endless plugin must time out")
	}
	if got, err := Run(ctx, dir, "fail", "keep me"); err == nil || !strings.Contains(err.Error(), "no luck") {
		t.Fatalf("a failing plugin must be an error with its message, got %+v, %v", got, err)
	}
	// An endless start section: (module (func loop br 0 end) (start 0))
	start := []byte("\x00asm\x01\x00\x00\x00\x01\x04\x01\x60\x00\x00\x03\x02\x01\x00\x08\x01\x00\x0a\x09\x01\x07\x00\x03\x40\x0c\x00\x0b\x0b")
	if err := os.WriteFile(filepath.Join(dir, "start.wasm"), start, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(ctx, dir, "start", ""); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("an endless start section must time out")
	}

	secret := filepath.Join(dir, "secret")
	if err := os.WriteFile(secret, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := Run(ctx, dir, "probe", secret); err != nil || got != (Result{Text: "nothing reachable"}) {
		t.Fatalf("probe = %+v, %v", got, err)
	}
	if got, err := Run(ctx, dir, "probe", "memory"); err == nil {
		t.Fatalf("256 MiB must not fit, got %+v", got)
	}
	if got, err := Run(ctx, dir, "probe", "flood"); err == nil || got.Replace {
		t.Fatalf("a cut-off answer must not replace the text, got %d bytes, %v", len(got.Text), err)
	}
	if got, err := Run(ctx, dir, "probe", "silent"); err != nil || got != (Result{}) {
		t.Fatalf("no output must not replace the text, got %+v, %v", got, err)
	}
	if _, err := Run(ctx, dir, "probe", strings.Repeat("x", maxText+1)); err == nil || !strings.Contains(err.Error(), "text too large") {
		t.Fatalf("input over 4 MB: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "huge.wasm"), make([]byte, maxWasm+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(ctx, dir, "huge", ""); err == nil || !strings.Contains(err.Error(), "file too large") {
		t.Fatalf("file over 16 MB: %v", err)
	}
	if _, err := Run(ctx, dir, "../wordcount", ""); err == nil {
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

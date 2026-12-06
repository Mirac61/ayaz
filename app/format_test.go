package app

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExpandFormatCommand(t *testing.T) {
	got, env := expandFormatCommand("clang-format --assume-filename=${file}")
	if !env || got != `clang-format --assume-filename="$AYAZ_FILE"` {
		t.Fatalf("got (%q, %v)", got, env)
	}
	// Already wrapped in double or single quotes should not double-quote.
	if g, _ := expandFormatCommand(`clang-format --assume-filename="${file}"`); g != `clang-format --assume-filename="$AYAZ_FILE"` {
		t.Fatalf("double-quoted placeholder: got %q", g)
	}
	if g, _ := expandFormatCommand(`clang-format --assume-filename='${file}'`); g != `clang-format --assume-filename="$AYAZ_FILE"` {
		t.Fatalf("single-quoted placeholder: got %q", g)
	}
	if g, env2 := expandFormatCommand("gofmt"); env2 || g != "gofmt" {
		t.Fatalf("no placeholder: got (%q, %v)", g, env2)
	}
}

func TestResolveFormatter(t *testing.T) {
	if got := resolveFormatter("src/main.cpp", ""); got != "clang-format --assume-filename=${file}" {
		t.Fatalf("default cpp = %q", got)
	}
	if got := resolveFormatter("main.go", ""); got != "" {
		t.Fatalf("default go = %q, want empty", got)
	}
	cfg := `{
		// override cpp and disable c
		"languages": {
			"cpp": { "formatter": "clang-format --style=Google --assume-filename=${file}" },
			"c": { "formatter": "" },
		}
	}`
	if got := resolveFormatter("a.cpp", cfg); got != "clang-format --style=Google --assume-filename=${file}" {
		t.Fatalf("override cpp = %q", got)
	}
	if got := resolveFormatter("a.c", cfg); got != "" {
		t.Fatalf("disabled c = %q, want empty", got)
	}
}

func TestFormatRejectsOutsideWorkspace(t *testing.T) {
	dir := t.TempDir()
	svc := NewWorkspaceService(nil)
	info, err := svc.Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { svc.Close(info.ID) })

	for _, bad := range []string{"", "../outside.cpp", "/etc/passwd"} {
		if _, err := svc.Format(info.ID, bad, "x"); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestRunFormatterSuccess(t *testing.T) {
	dir := t.TempDir()
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), "tr a-z A-Z", "int main() {}\n", 2*time.Second)
	if err != nil {
		t.Fatalf("runFormatter: %v", err)
	}
	if out != "INT MAIN() {}\n" {
		t.Fatalf("got %q, want %q", out, "INT MAIN() {}\n")
	}
}

func TestRunFormatterPassesFilePathSafely(t *testing.T) {
	dir := t.TempDir()
	// Special characters ($(...), quotes, spaces) must be passed verbatim without shell evaluation.
	file := filepath.Join(dir, "sub dir", "it's $(id).cpp")
	out, err := runFormatter(dir, file, "printf %s ${file}", "", 2*time.Second)
	if err != nil {
		t.Fatalf("runFormatter: %v", err)
	}
	if out != file {
		t.Fatalf("got %q, want %q", out, file)
	}
}

func TestRunFormatterMissingBinary(t *testing.T) {
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "nonexistent-formatter-xyz-12345", "x", 2*time.Second)
	if err == nil || !strings.Contains(err.Error(), "formatter not found") {
		t.Fatalf("expected formatter not found error, got %v", err)
	}
}

func TestRunFormatterNonZeroExit(t *testing.T) {
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "sh -c 'echo bad syntax >&2; exit 1'", "x", 2*time.Second)
	if err == nil || !strings.Contains(err.Error(), "bad syntax") {
		t.Fatalf("expected stderr in error, got %v", err)
	}
}

func TestRunFormatterTimeout(t *testing.T) {
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "sleep 5", "x", 100*time.Millisecond)
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("expected timeout error, got %v", err)
	}
}

func TestRunFormatterClangFormat(t *testing.T) {
	if _, err := exec.LookPath("clang-format"); err != nil {
		t.Skip("clang-format not installed")
	}
	dir := t.TempDir()
	src := "int main(){return 0;}\n"
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), "clang-format --assume-filename=${file}", src, 3*time.Second)
	if err != nil {
		t.Fatalf("clang-format: %v", err)
	}
	if out == src || !strings.Contains(out, "int main()") {
		t.Fatalf("expected formatted C++ output, got %q", out)
	}
}

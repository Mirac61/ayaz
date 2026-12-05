package app

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExpandFormatCommand(t *testing.T) {
	got := expandFormatCommand("clang-format --assume-filename=${file}", "/tmp/my dir/it's.cpp")
	want := "clang-format --assume-filename='/tmp/my dir/it'\\''s.cpp'"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	// Already wrapped in double or single quotes should not double-quote.
	if g := expandFormatCommand(`clang-format --assume-filename="${file}"`, "/tmp/a b.cpp"); g != "clang-format --assume-filename='/tmp/a b.cpp'" {
		t.Fatalf("double-quoted placeholder: got %q", g)
	}
	if g := expandFormatCommand(`clang-format --assume-filename='${file}'`, "/tmp/a b.cpp"); g != "clang-format --assume-filename='/tmp/a b.cpp'" {
		t.Fatalf("single-quoted placeholder: got %q", g)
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

func TestRunFormatterPassesFilePath(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "sub dir", "hello.cpp")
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

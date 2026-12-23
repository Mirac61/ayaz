package app

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if os.Getenv("AYAZ_CAPTURE_ARGS") == "1" {
		fmt.Print(strings.Join(os.Args[1:], "\n"))
		return
	}
	os.Exit(m.Run())
}

func TestExpandFormatCommand(t *testing.T) {
	envRef := "$AYAZ_FILE"
	if runtime.GOOS == "windows" {
		envRef = "%AYAZ_FILE%"
	}
	got, env := expandFormatCommand("clang-format --assume-filename=${file}")
	if !env || got != `clang-format --assume-filename="`+envRef+`"` {
		t.Fatalf("got (%q, %v)", got, env)
	}
	// Already wrapped in double or single quotes should not break quoting.
	if g, _ := expandFormatCommand(`clang-format --assume-filename="${file}"`); g != `clang-format --assume-filename="`+envRef+`"` {
		t.Fatalf("double-quoted placeholder: got %q", g)
	}
	if g, _ := expandFormatCommand(`clang-format "--assume-filename=${file}"`); g != `clang-format "--assume-filename=`+envRef+`"` {
		t.Fatalf("inside double-quoted flag: got %q", g)
	}
	if runtime.GOOS != "windows" {
		if g, _ := expandFormatCommand(`clang-format --assume-filename='${file}'`); g != `clang-format --assume-filename="`+envRef+`"` {
			t.Fatalf("single-quoted placeholder: got %q", g)
		}
	}
	if g, env2 := expandFormatCommand("gofmt"); env2 || g != "gofmt" {
		t.Fatalf("no placeholder: got (%q, %v)", g, env2)
	}
}

func TestResolveFormatter(t *testing.T) {
	cpp := []languagePack{{Extensions: []string{"c", "h", "cpp"}, Formatter: &packFormatter{Command: "clang-format --assume-filename=${file}"}}}
	if got := resolveFormatter("src/main.cpp", "", nil); got != "" {
		t.Fatalf("cpp without its pack = %q", got)
	}
	if got := resolveFormatter("src/main.cpp", "", cpp); got != "clang-format --assume-filename=${file}" {
		t.Fatalf("default cpp = %q", got)
	}
	for file, want := range map[string]string{"a.sh": "shfmt", "a.bash": "shfmt", "a.py": "", "a.lua": "stylua -", "a.zsh": ""} {
		if got := resolveFormatter(file, "", nil); got != want {
			t.Fatalf("default %s = %q, want %q", file, got, want)
		}
	}
	if got := resolveFormatter("main.go", "", nil); got != "" {
		t.Fatalf("default go = %q, want empty", got)
	}
	cfg := `{
		// override cpp and disable c
		"languages": {
			"cpp": { "formatter": "clang-format --style=Google --assume-filename=${file}" },
			"c": { "formatter": "" },
		}
	}`
	if got := resolveFormatter("a.cpp", cfg, cpp); got != "clang-format --style=Google --assume-filename=${file}" {
		t.Fatalf("override cpp = %q", got)
	}
	if got := resolveFormatter("a.c", cfg, cpp); got != "" {
		t.Fatalf("disabled c = %q, want empty", got)
	}
	// The global formatter beats a language pack, as for every pack.
	globalCfg := `{ "formatter": "prettier --stdin-filepath ${file}" }`
	if got := resolveFormatter("a.cpp", globalCfg, cpp); got != "prettier --stdin-filepath ${file}" {
		t.Fatalf("global formatter over cpp = %q", got)
	}
	if got := resolveFormatter("a.ts", globalCfg, nil); got != "prettier --stdin-filepath ${file}" {
		t.Fatalf("global formatter over ts = %q", got)
	}
	// A language pack beats the global formatter too: prettier cannot format Rust or Python.
	packs := []languagePack{
		{Extensions: []string{"rs"}, Formatter: &packFormatter{Command: "rustfmt"}},
		{Extensions: []string{"py"}, Formatter: &packFormatter{Command: "ruff format -"}},
	}
	if got := resolveFormatter("a.rs", globalCfg, packs); got != "rustfmt" {
		t.Fatalf("global formatter over the rust pack = %q", got)
	}
	if got := resolveFormatter("a.py", globalCfg, packs); got != "ruff format -" {
		t.Fatalf("global formatter over the python pack = %q", got)
	}
	if got := resolveFormatter("a.ts", globalCfg, packs); got != "prettier --stdin-filepath ${file}" {
		t.Fatalf("global formatter over ts with packs = %q", got)
	}
	// The per-language setting still beats the pack.
	langCfg := `{ "formatter": "prettier", "languages": { "rs": { "formatter": "rustfmt --edition 2024" } } }`
	if got := resolveFormatter("a.rs", langCfg, packs); got != "rustfmt --edition 2024" {
		t.Fatalf("per-language formatter over the pack = %q", got)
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

func requirePOSIX(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell test")
	}
}

func TestRunFormatterSuccess(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), "tr a-z A-Z", "int main() {}\n", 30*time.Second)
	if err != nil {
		t.Fatalf("runFormatter: %v", err)
	}
	if out != "INT MAIN() {}\n" {
		t.Fatalf("got %q, want %q", out, "INT MAIN() {}\n")
	}
}

func TestRunFormatterCompoundCommand(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), "cat && printf suffix", "head:", 30*time.Second)
	if err != nil {
		t.Fatalf("compound runFormatter: %v", err)
	}
	if out != "head:suffix" {
		t.Fatalf("got %q, want %q", out, "head:suffix")
	}
}

func TestRunFormatterLeadingEnvVar(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), `FOO=bar sh -c 'cat && printf :$FOO'`, "head", 30*time.Second)
	if err != nil {
		t.Fatalf("leading env runFormatter: %v", err)
	}
	if out != "head:bar" {
		t.Fatalf("got %q, want %q", out, "head:bar")
	}
}

func TestRunFormatterPassesFilePathSafely(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	// Special characters ($(...), quotes, spaces) must be passed verbatim without shell evaluation.
	file := filepath.Join(dir, "sub dir", "it's $(id).cpp")
	out, err := runFormatter(dir, file, "printf %s ${file}", "", 30*time.Second)
	if err != nil {
		t.Fatalf("runFormatter: %v", err)
	}
	if out != file {
		t.Fatalf("got %q, want %q", out, file)
	}
	// Placeholder inside a double-quoted flag must also keep spaces as a single argument.
	outQuoted, err := runFormatter(dir, file, `printf %s "--assume-filename=${file}"`, "", 30*time.Second)
	if err != nil {
		t.Fatalf("quoted flag runFormatter: %v", err)
	}
	if outQuoted != "--assume-filename="+file {
		t.Fatalf("got %q, want %q", outQuoted, "--assume-filename="+file)
	}
}

func TestRunFormatterMissingBinary(t *testing.T) {
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "nonexistent-formatter-xyz-12345", "x", 30*time.Second)
	if err == nil || !strings.Contains(err.Error(), "formatter not found") {
		t.Fatalf("expected formatter not found error, got %v", err)
	}
}

func TestRunFormatterNonZeroExit(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "sh -c 'echo bad syntax >&2; exit 1'", "x", 30*time.Second)
	if err == nil || !strings.Contains(err.Error(), "bad syntax") {
		t.Fatalf("expected stderr in error, got %v", err)
	}
}

func TestRunFormatterTimeout(t *testing.T) {
	requirePOSIX(t)
	dir := t.TempDir()
	_, err := runFormatter(dir, filepath.Join(dir, "a.cpp"), "sleep 5", "x", 100*time.Millisecond)
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("expected timeout error, got %v", err)
	}
}

func TestRunFormatterCapturesFileArg(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CAPTURE_ARGS", "1")
	exe := `"` + os.Args[0] + `"`
	for _, rel := range []string{"plain.cpp", filepath.Join("dir with spaces", "my file.cpp")} {
		file := filepath.Join(dir, rel)
		out, err := runFormatter(dir, file, exe+` --assume-filename=${file}`, "", 30*time.Second)
		if err != nil {
			t.Fatalf("runFormatter(%q): %v", rel, err)
		}
		want := "--assume-filename=" + file
		if out != want {
			t.Fatalf("for %q: got %q, want %q", rel, out, want)
		}
	}
}

func TestRunFormatterClangFormat(t *testing.T) {
	if _, err := exec.LookPath("clang-format"); err != nil {
		t.Skip("clang-format not installed")
	}
	dir := t.TempDir()
	src := "int main(){return 0;}\n"
	out, err := runFormatter(dir, filepath.Join(dir, "main.cpp"), "clang-format --assume-filename=${file}", src, 30*time.Second)
	if err != nil {
		t.Fatalf("clang-format: %v", err)
	}
	if out == src || !strings.Contains(out, "int main()") {
		t.Fatalf("expected formatted C++ output, got %q", out)
	}
}

func TestRunFormatterRejectsEmptyOutput(t *testing.T) {
	if _, err := runFormatter(t.TempDir(), "a.sh", "true", "echo hi\n", time.Second); err == nil {
		t.Fatal("empty output for non-empty input must fail")
	}
	if out, err := runFormatter(t.TempDir(), "a.sh", "true", "", 30*time.Second); err != nil || out != "" {
		t.Fatalf("empty file stays empty: %q %v", out, err)
	}
}

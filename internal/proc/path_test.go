package proc

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseZshrcPaths(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX paths")
	}
	fakeHome := "/Users/testuser"
	content := `
# Some comment
export PATH="/usr/local/bin:$PATH"
export PATH="$HOME/.local/bin:$PATH"
PATH="${HOME}/bin:${PATH}:/custom/tool"
path+=('/Users/testuser/.cargo/bin')
path+=("${HOME}/.bun/bin")
path=('/opt/homebrew/bin' $path)
# export PATH="/commented/out:$PATH"
`
	paths := parseZshrcPaths(content, fakeHome)
	expected := []string{
		"/usr/local/bin",
		"/Users/testuser/.local/bin",
		"/Users/testuser/bin",
		"/custom/tool",
		"/Users/testuser/.cargo/bin",
		"/Users/testuser/.bun/bin",
		"/opt/homebrew/bin",
	}

	if len(paths) != len(expected) {
		t.Fatalf("got %d paths, want %d: %v", len(paths), len(expected), paths)
	}
	for i, want := range expected {
		if paths[i] != want {
			t.Errorf("at [%d]: got %q, want %q", i, paths[i], want)
		}
	}
}

func TestDetectMasonPaths(t *testing.T) {
	t.Setenv("XDG_DATA_HOME", "")
	temp := t.TempDir()
	masonBin := filepath.Join(temp, ".local", "share", "nvim", "mason", "bin")
	if err := os.MkdirAll(masonBin, 0755); err != nil {
		t.Fatal(err)
	}

	paths := detectMasonPaths(temp)
	if len(paths) != 1 || paths[0] != masonBin {
		t.Errorf("expected [%q], got %v", masonBin, paths)
	}
}

func TestDetectMisePaths(t *testing.T) {
	t.Setenv("XDG_DATA_HOME", "")
	temp := t.TempDir()
	miseShims := filepath.Join(temp, ".local", "share", "mise", "shims")
	miseBin := filepath.Join(temp, ".local", "bin")
	if err := os.MkdirAll(miseShims, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(miseBin, 0755); err != nil {
		t.Fatal(err)
	}

	paths := detectMisePaths(temp)
	if len(paths) != 2 {
		t.Fatalf("expected 2 paths, got %v", paths)
	}
	if paths[0] != miseShims || paths[1] != miseBin {
		t.Errorf("expected [%q, %q], got %v", miseShims, miseBin, paths)
	}
}

func TestDetectNvmPaths(t *testing.T) {
	t.Setenv("NVM_DIR", "")
	temp := t.TempDir()
	nodeV20 := filepath.Join(temp, ".nvm", "versions", "node", "v20.10.0", "bin")
	nodeV22 := filepath.Join(temp, ".nvm", "versions", "node", "v22.1.0", "bin")
	if err := os.MkdirAll(nodeV20, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(nodeV22, 0755); err != nil {
		t.Fatal(err)
	}

	// Set default alias to v20
	aliasDir := filepath.Join(temp, ".nvm", "alias")
	if err := os.MkdirAll(aliasDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(aliasDir, "default"), []byte("v20.10.0\n"), 0644); err != nil {
		t.Fatal(err)
	}

	paths := detectNvmPaths(temp)
	if len(paths) != 2 {
		t.Fatalf("expected 2 paths, got %v", paths)
	}
	// Default alias v20 should be first, followed by v22
	if paths[0] != nodeV20 {
		t.Errorf("expected default %q first, got %q", nodeV20, paths[0])
	}
	if paths[1] != nodeV22 {
		t.Errorf("expected %q second, got %q", nodeV22, paths[1])
	}
}

func TestEnrichPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX paths")
	}
	orig := "/usr/bin:/bin"
	enriched := EnrichPath(orig)
	if !strings.Contains(enriched, orig) {
		t.Errorf("enriched PATH %q does not contain original %q", enriched, orig)
	}

	// Verify no duplicates
	parts := strings.Split(enriched, string(os.PathListSeparator))
	seen := make(map[string]bool)
	for _, p := range parts {
		if seen[p] {
			t.Errorf("duplicate path found in enriched PATH: %q", p)
		}
		seen[p] = true
	}
}

func TestAvailableAndCommand(t *testing.T) {
	shell := Shell()
	if !Available("", shell, "ls") {
		t.Errorf("ls should be available")
	}
	if Available("", shell, "non_existent_binary_xyz_12345") {
		t.Errorf("non_existent_binary should not be available")
	}

	cmd := Command(shell, "echo 'hello world'")
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("command failed: %v", err)
	}
	if !strings.Contains(string(out), "hello world") {
		t.Errorf("unexpected output: %q", string(out))
	}
}

func TestProgramOf(t *testing.T) {
	for in, want := range map[string]string{
		"gopls serve":                    "gopls",
		"  ./agent --x":                  "./agent",
		"'/tmp/Agent Tools/agent' --std": "/tmp/Agent Tools/agent",
		`"/a b/c"`:                       "/a b/c",
		"":                               "",
	} {
		if got := ProgramOf(in); got != want {
			t.Errorf("ProgramOf(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDiscoverDeveloperPathsDotnetTools(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	tools := filepath.Join(home, ".dotnet", "tools")
	has := func() bool {
		for _, p := range DiscoverDeveloperPaths() {
			if p == tools {
				return true
			}
		}
		return false
	}
	if has() {
		t.Fatal("missing dir must not be listed")
	}
	if err := os.MkdirAll(tools, 0o755); err != nil {
		t.Fatal(err)
	}
	if !has() {
		t.Fatal(".dotnet/tools not discovered")
	}
}

func TestLookInFindsExecutablesInGivenDirs(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "ayaz-fake-tool"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "ayaz-not-exec"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	t.Setenv("PATH", "/nonexistent")
	dirs := strings.Join([]string{"", ".", "/nonexistent", dir}, string(os.PathListSeparator))

	if p, err := lookIn("ayaz-fake-tool", dirs); err != nil || p != filepath.Join(dir, "ayaz-fake-tool") {
		t.Fatalf("lookIn = %q, %v", p, err)
	}
	// a relative or empty entry must never resolve to a program in the current folder
	if p, err := lookIn("ayaz-fake-tool", strings.Join([]string{"", "."}, string(os.PathListSeparator))); err == nil {
		t.Errorf("lookIn through relative entries = %q, want an error", p)
	}
	for _, name := range []string{"ayaz-not-exec", "ayaz-missing", "../ayaz-fake-tool"} {
		if p, err := lookIn(name, dirs); err == nil {
			t.Errorf("lookIn(%q) = %q, want an error", name, p)
		}
	}
}

func TestPathFollowsAChangedProcessPath(t *testing.T) {
	t.Setenv("PATH", "/only/this")
	if got := Path(); got != "/only/this" {
		t.Fatalf("Path = %q, want the changed PATH untouched", got)
	}
	if env := Env(); env[len(env)-1] != "PATH=/only/this" {
		t.Fatalf("Env ends with %q", env[len(env)-1])
	}
}

func TestWarmPathRacesSafelyWithReaders(t *testing.T) {
	WarmPath()
	want := Path()
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if got := Path(); got != want {
				t.Errorf("Path changed between calls: %q vs %q", got, want)
			}
		}()
	}
	wg.Wait()
}

func TestStaticPathsNeedNoShell(t *testing.T) {
	home := t.TempDir()
	bin := filepath.Join(home, "go", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(staticPaths(home), bin) {
		t.Errorf("staticPaths(%q) = %v, want it to include %q", home, staticPaths(home), bin)
	}
}

func TestLookInKeepsPathOrder(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	first, second := t.TempDir(), t.TempDir()
	for _, d := range []string{first, second} {
		if err := os.WriteFile(filepath.Join(d, "ayaz-twin"), []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	dirs := strings.Join([]string{first, second}, string(os.PathListSeparator))
	if p, _ := lookIn("ayaz-twin", dirs); p != filepath.Join(first, "ayaz-twin") {
		t.Fatalf("lookIn = %q, want the first directory's", p)
	}
}

// The developer directories come before the app's own PATH, and a child gets them in its environment.
func TestLookPathAndToolPreferDeveloperDirs(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	dev, app := t.TempDir(), t.TempDir()
	for _, d := range []string{dev, app} {
		if err := os.WriteFile(filepath.Join(d, "ayaz-twin"), []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", app)
	oldStart, oldEnriched := startPath, enrichedPath
	startPath = app
	enrichedPath = func() string { return dev + string(os.PathListSeparator) + app }
	t.Cleanup(func() { startPath, enrichedPath = oldStart, oldEnriched })

	if p, err := LookPath("ayaz-twin"); err != nil || p != filepath.Join(dev, "ayaz-twin") {
		t.Fatalf("LookPath = %q, %v; want the developer directory's", p, err)
	}
	cmd := Tool("ayaz-twin")
	if cmd.Path != filepath.Join(dev, "ayaz-twin") {
		t.Fatalf("Tool Path = %q", cmd.Path)
	}
	if got, want := cmd.Env[len(cmd.Env)-1], "PATH="+dev+string(os.PathListSeparator)+app; got != want {
		t.Fatalf("Tool env ends with %q, want %q", got, want)
	}
}

func TestToolFindsTheProgramAndHandsOnPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "ayaz-echo-path"), []byte("#!/bin/sh\nprintf %s \"$PATH\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+"/usr/bin")
	cmd := Tool("ayaz-echo-path")
	if cmd.Path != filepath.Join(dir, "ayaz-echo-path") {
		t.Fatalf("Path = %q", cmd.Path)
	}
	out, err := cmd.Output()
	if err != nil || string(out) != os.Getenv("PATH") {
		t.Fatalf("the program saw PATH %q (%v), want %q", out, err, os.Getenv("PATH"))
	}
	if cmd := ToolContext(t.Context(), "ayaz-echo-path"); cmd.Path != filepath.Join(dir, "ayaz-echo-path") {
		t.Fatalf("ToolContext Path = %q", cmd.Path)
	}
	// a program that is nowhere stays a plain name: Start reports it
	if cmd := Tool("ayaz-no-such-program"); cmd.Start() == nil {
		t.Fatal("a missing program must not start")
	}
}

func TestLookPathFastNeedsNoShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	home := t.TempDir()
	bin := filepath.Join(home, "go", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "ayaz-fast-tool"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("PATH", "/nonexistent")
	if p, err := LookPathFast("ayaz-fast-tool"); err != nil || p != filepath.Join(bin, "ayaz-fast-tool") {
		t.Fatalf("LookPathFast = %q, %v", p, err)
	}
}

// An execute bit of another class does not make a file runnable for this user: the search goes on to the next candidate.
func TestLookInSkipsFilesThisUserCannotRun(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs POSIX permission bits and a user that is not root")
	}
	first, second := t.TempDir(), t.TempDir()
	// owner: rw-, group: --x: the owner cannot run it
	if err := os.WriteFile(filepath.Join(first, "ayaz-twin"), []byte("#!/bin/sh\n"), 0o610); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(second, "ayaz-twin"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	dirs := strings.Join([]string{first, second}, string(os.PathListSeparator))
	if p, err := lookIn("ayaz-twin", dirs); err != nil || p != filepath.Join(second, "ayaz-twin") {
		t.Fatalf("lookIn = %q, %v, want the second directory's", p, err)
	}
}

// The first PATH resolution may wait for the interactive shell; a caller with a deadline gets the start PATH instead.
func TestPathBeforeStopsAtTheDeadline(t *testing.T) {
	// On Windows init has already changed PATH, which pathBefore would return at once
	t.Setenv("PATH", startPath)
	release := make(chan struct{})
	defer close(release)
	saved := enrichedPath
	enrichedPath = func() string { <-release; return "/enriched" }
	defer func() { enrichedPath = saved }()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if got := pathBefore(ctx); got != startPath {
		t.Fatalf("pathBefore = %q, want the start PATH %q", got, startPath)
	}
}

// A program the shell started can keep its stdout open after the shell was killed at the timeout; the query still returns.
func TestQueryShellPathReturnsWhenAChildHoldsThePipe(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh")
	}
	shell := filepath.Join(t.TempDir(), "slow-shell")
	if err := os.WriteFile(shell, []byte("#!/bin/sh\nsleep 10 &\nsleep 10\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	if got := queryShellPath(shell); got != nil {
		t.Fatalf("queryShellPath = %v, want nil", got)
	}
	if d := time.Since(start); d > 4*time.Second {
		t.Fatalf("queryShellPath took %v, want about its 1.2 s timeout", d)
	}
}

// An install may create its bin folder after the app started; the server must be found without a restart.
func TestEnrichPathKeepsInstallDirs(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	parts := filepath.SplitList(EnrichPath("/usr/bin"))
	for _, dir := range []string{filepath.Join(home, ".local", "bin"), filepath.Join(home, "go", "bin"), filepath.Join(home, ".bun", "bin")} {
		if !slices.Contains(parts, dir) {
			t.Errorf("EnrichPath = %v, want it to include %q", parts, dir)
		}
	}
}

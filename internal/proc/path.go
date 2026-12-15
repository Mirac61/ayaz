package proc

import (
	"bufio"
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

// startPath is the PATH the app started with. enrichedPath adds the developer bin directories to it, worked out once
// on first use instead of before main. It is not written back with os.Setenv: a late Setenv would race with children
// that read the environment.
var (
	startPath    = os.Getenv("PATH")
	enrichedPath = sync.OnceValue(func() string { return EnrichPath(startPath) })
)

// Path is the PATH child processes should get: the enriched start PATH, or the process PATH if that was changed since.
func Path() string {
	if cur := os.Getenv("PATH"); cur != startPath {
		return cur
	}
	return enrichedPath()
}

// pathBefore is Path(), but gives the start PATH when ctx ends before the developer directories are known: the first
// call may wait for the interactive shell, and a caller with a deadline must not wait longer than that.
func pathBefore(ctx context.Context) string {
	if cur := os.Getenv("PATH"); cur != startPath {
		return cur
	}
	done := make(chan string, 1)
	resolve := enrichedPath
	go func() { done <- resolve() }()
	select {
	case p := <-done:
		return p
	case <-ctx.Done():
		return startPath
	}
}

// Env is the environment for a child process that starts user tools itself (git hooks, filters, signing).
func Env() []string { return append(os.Environ(), "PATH="+Path()) }

// WarmPath works out the enriched PATH in the background, so the first terminal or language server does not wait for it.
func WarmPath() {
	// On Windows init already wrote it into PATH.
	if runtime.GOOS == "windows" {
		return
	}
	warm := enrichedPath
	go func() { _ = warm() }()
}

// LookPath is exec.LookPath on Path(): the developer directories come before the app's own PATH, as they did when they
// were written into it at start, so a Finder-started app finds Homebrew's git before /usr/bin/git. The result is a path,
// so exec.Command does not look it up again.
func LookPath(name string) (string, error) {
	if runtime.GOOS == "windows" || strings.ContainsRune(name, filepath.Separator) {
		return exec.LookPath(name)
	}
	return lookIn(name, Path())
}

// LookPathFast is LookPath without the shell query for the PATH, for callers on the startup path: it only checks
// directories that need a stat, then the app's own PATH.
func LookPathFast(name string) (string, error) {
	dirs := append(staticPaths(homeDir()), filepath.SplitList(os.Getenv("PATH"))...)
	return lookIn(name, strings.Join(dirs, string(os.PathListSeparator)))
}

// Tool is exec.Command for a program on the developer PATH (git, a debug server), with that PATH in its environment,
// so the tools it starts itself (git hooks, filters, `env node`) are found too.
func Tool(name string, args ...string) *exec.Cmd {
	return toolCommand(exec.Command, name, args)
}

// ToolContext is Tool that ends with ctx.
func ToolContext(ctx context.Context, name string, args ...string) *exec.Cmd {
	return toolCommand(func(name string, args ...string) *exec.Cmd { return exec.CommandContext(ctx, name, args...) }, name, args)
}

func toolCommand(command func(string, ...string) *exec.Cmd, name string, args []string) *exec.Cmd {
	if p, err := LookPath(name); err == nil {
		name = p
	}
	cmd := command(name, args...)
	cmd.Env = Env()
	return cmd
}

// lookIn finds the executable name in the absolute directories of the PATH list dirs, in order. A relative or empty
// entry is skipped: it would run a program from the current folder.
func lookIn(name, dirs string) (string, error) {
	if name == "" || strings.ContainsRune(name, filepath.Separator) {
		return "", exec.ErrNotFound
	}
	for _, dir := range filepath.SplitList(dirs) {
		if !filepath.IsAbs(dir) {
			continue
		}
		// exec.LookPath on the full path checks that this user can run the file (and PATHEXT on Windows), so an
		// unusable earlier candidate does not hide a usable later one.
		if p, err := exec.LookPath(filepath.Join(dir, name)); err == nil {
			return p, nil
		}
	}
	return "", exec.ErrNotFound
}

func homeDir() string {
	home, _ := os.UserHomeDir()
	return home
}

// ProgramOf returns the first shell word of command with its quotes removed: `'/a b/agent' --stdio` gives `/a b/agent`.
func ProgramOf(command string) string {
	var w strings.Builder
	var quote rune
	for _, r := range strings.TrimSpace(command) {
		switch {
		case quote != 0 && r == quote:
			quote = 0
		case quote == 0 && (r == '\'' || r == '"'):
			quote = r
		case quote == 0 && (r == ' ' || r == '\t'):
			return w.String()
		default:
			w.WriteRune(r)
		}
	}
	return w.String() // shortcut: no backslash escapes, a path with a backslash-escaped space is read wrong
}

// quoteShell returns s wrapped in single quotes with existing single quotes escaped.
func quoteShell(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// detectMasonPaths checks for Mason binary directories (Neovim LSP manager).
func detectMasonPaths(home string) []string {
	var paths []string
	if home != "" {
		paths = append(paths, filepath.Join(home, ".local", "share", "nvim", "mason", "bin"))
	}
	if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
		paths = append(paths, filepath.Join(xdg, "nvim", "mason", "bin"))
	}
	return filterExistingDirs(paths)
}

// detectMisePaths checks for mise (rtx) shims and bins.
func detectMisePaths(home string) []string {
	var paths []string
	if home != "" {
		paths = append(paths,
			filepath.Join(home, ".local", "share", "mise", "shims"),
			filepath.Join(home, ".local", "bin"),
		)
	}
	if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
		paths = append(paths, filepath.Join(xdg, "mise", "shims"))
	}
	return filterExistingDirs(paths)
}

// detectNvmPaths checks for NVM node versions and shims.
func detectNvmPaths(home string) []string {
	nvmDir := os.Getenv("NVM_DIR")
	if nvmDir == "" && home != "" {
		nvmDir = filepath.Join(home, ".nvm")
	}
	if nvmDir == "" {
		return nil
	}

	var paths []string
	currentBin := filepath.Join(nvmDir, "current", "bin")
	if isDir(currentBin) {
		paths = append(paths, currentBin)
	}

	// Check default alias
	defaultAlias := filepath.Join(nvmDir, "alias", "default")
	var defaultVer string
	if data, err := os.ReadFile(defaultAlias); err == nil {
		defaultVer = strings.TrimSpace(string(data))
	}

	nodeDir := filepath.Join(nvmDir, "versions", "node")
	if entries, err := os.ReadDir(nodeDir); err == nil {
		var versions []string
		for _, e := range entries {
			if e.IsDir() {
				versions = append(versions, e.Name())
			}
		}
		// Sort versions descending (e.g. v22 before v20)
		sort.Slice(versions, func(i, j int) bool {
			return versions[i] > versions[j]
		})

		// Put defaultVer first if matched
		if defaultVer != "" {
			for i, v := range versions {
				if v == defaultVer || strings.HasPrefix(v, defaultVer) {
					versions = append([]string{v}, append(versions[:i], versions[i+1:]...)...)
					break
				}
			}
		}

		for _, v := range versions {
			binDir := filepath.Join(nodeDir, v, "bin")
			if isDir(binDir) {
				paths = append(paths, binDir)
			}
		}
	}

	return filterExistingDirs(paths)
}

// detectBrewPaths checks standard Homebrew and Linuxbrew installation prefixes.
func detectBrewPaths(home string) []string {
	var paths []string
	paths = append(paths,
		"/opt/homebrew/bin",
		"/opt/homebrew/sbin",
		"/usr/local/bin",
		"/usr/local/sbin",
		"/home/linuxbrew/.linuxbrew/bin",
		"/home/linuxbrew/.linuxbrew/sbin",
	)
	if home != "" {
		paths = append(paths,
			filepath.Join(home, ".linuxbrew", "bin"),
			filepath.Join(home, ".linuxbrew", "sbin"),
		)
	}
	return filterExistingDirs(paths)
}

// detectZshrcPaths attempts to run zsh interactively to resolve the user's complete PATH from .zshrc,
// falling back to static parsing of ~/.zshrc if zsh fails or times out.
func detectZshrcPaths(home string) []string {
	if home == "" {
		return nil
	}
	zshrcFile := filepath.Join(home, ".zshrc")
	if _, err := os.Stat(zshrcFile); err != nil {
		return nil
	}

	// Method A: Run zsh -i -c 'printf ...' with timeout
	paths := queryShellPath("zsh")
	if len(paths) > 0 {
		return filterExistingDirs(paths)
	}

	// Method B: Static parsing fallback
	if data, err := os.ReadFile(zshrcFile); err == nil {
		return filterExistingDirs(parseZshrcPaths(string(data), home))
	}
	return nil
}

// queryShellPath runs the specified shell in interactive mode to get $PATH.
func queryShellPath(shell string) []string {
	ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer cancel()

	cmd := exec.CommandContext(ctx, shell, "-i", "-c", `printf "__AYAZ_PATH__%s__AYAZ_PATH__" "$PATH"`)
	cmd.Stdin = nil
	// A program the shell started may hold the pipe open after the shell was killed at the timeout.
	cmd.WaitDelay = 200 * time.Millisecond
	var stdout bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = nil

	if err := cmd.Run(); err != nil {
		return nil
	}

	out := stdout.String()
	start := strings.Index(out, "__AYAZ_PATH__")
	if start == -1 {
		return nil
	}
	start += len("__AYAZ_PATH__")
	end := strings.Index(out[start:], "__AYAZ_PATH__")
	if end == -1 {
		return nil
	}

	rawPath := out[start : start+end]
	var res []string
	for _, p := range strings.Split(rawPath, string(os.PathListSeparator)) {
		p = strings.TrimSpace(p)
		if p != "" {
			res = append(res, p)
		}
	}
	return res
}

var (
	exportPathRegex = regexp.MustCompile(`(?:export\s+)?PATH\s*=\s*["']?([^"'\n]+)["']?`)
	pathArrayRegex  = regexp.MustCompile(`path\s*\+?=\s*\(\s*([^)]+)\s*\)`)
)

// parseZshrcPaths parses lines like PATH="..." or path+=(...) in zshrc text.
func parseZshrcPaths(content string, home string) []string {
	var paths []string
	scanner := bufio.NewScanner(strings.NewReader(content))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "#") {
			continue
		}

		if m := exportPathRegex.FindStringSubmatch(line); len(m) > 1 {
			parts := strings.Split(m[1], ":")
			for _, part := range parts {
				part = strings.TrimSpace(part)
				if part == "" || part == "$PATH" || part == "${PATH}" {
					continue
				}
				resolved := expandHome(part, home)
				if resolved != "" {
					paths = append(paths, resolved)
				}
			}
		}

		if m := pathArrayRegex.FindStringSubmatch(line); len(m) > 1 {
			fields := strings.Fields(m[1])
			for _, f := range fields {
				f = strings.Trim(f, `"'`)
				if f == "" || f == "$path" || f == "${path}" {
					continue
				}
				resolved := expandHome(f, home)
				if resolved != "" {
					paths = append(paths, resolved)
				}
			}
		}
	}
	return paths
}

func expandHome(path string, home string) string {
	if strings.HasPrefix(path, "~/") {
		return filepath.Join(home, path[2:])
	}
	if strings.HasPrefix(path, "$HOME/") {
		return filepath.Join(home, path[6:])
	}
	if strings.HasPrefix(path, "${HOME}/") {
		return filepath.Join(home, path[8:])
	}
	if strings.Contains(path, "$") {
		return "" // skip complex shell variable expansions in static parser
	}
	return filepath.Clean(path)
}

func isDir(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

func filterExistingDirs(paths []string) []string {
	var res []string
	seen := make(map[string]bool)
	for _, p := range paths {
		cleaned := filepath.Clean(p)
		if cleaned != "" && !seen[cleaned] && isDir(cleaned) {
			seen[cleaned] = true
			res = append(res, cleaned)
		}
	}
	return res
}

// DiscoverDeveloperPaths collects binary directories from .zshrc, Mason, mise, nvm, brew and standard tool paths.
func DiscoverDeveloperPaths() []string {
	home, _ := os.UserHomeDir()
	// .zshrc paths first (highest priority: user's personal shell configuration)
	return filterExistingDirs(append(detectZshrcPaths(home), staticPaths(home)...))
}

// staticPaths are the developer directories that need no shell to find: Mason, mise, nvm, brew and standard tool paths.
func staticPaths(home string) []string {
	var candidates []string

	// 2. Mason paths (~/.local/share/nvim/mason/bin)
	candidates = append(candidates, detectMasonPaths(home)...)

	// 3. mise paths (~/.local/share/mise/shims)
	candidates = append(candidates, detectMisePaths(home)...)

	// 4. nvm paths (~/.nvm/versions/node/*/bin)
	candidates = append(candidates, detectNvmPaths(home)...)

	// 5. brew paths (/opt/homebrew/bin, etc.)
	candidates = append(candidates, detectBrewPaths(home)...)

	// 6. Windows-specific package managers (Scoop, Mason on Windows)
	if localAppData := os.Getenv("LOCALAPPDATA"); localAppData != "" {
		candidates = append(candidates,
			filepath.Join(localAppData, "nvim-data", "mason", "bin"),
			filepath.Join(localAppData, "mise", "shims"),
		)
	}
	if home != "" {
		candidates = append(candidates,
			filepath.Join(home, "scoop", "shims"),
			filepath.Join(home, "scoop", "apps"),
		)
	}

	// 7. Common developer bin directories
	if home != "" {
		candidates = append(candidates,
			filepath.Join(home, "go", "bin"),
			filepath.Join(home, ".cargo", "bin"),
			filepath.Join(home, ".bun", "bin"),
			filepath.Join(home, ".dotnet", "tools"),
			filepath.Join(home, ".local", "bin"),
			filepath.Join(home, "bin"),
		)
	}

	return filterExistingDirs(candidates)
}

// EnrichPath computes a new PATH containing all discovered developer paths prepended to the current PATH.
func EnrichPath(currentPath string) string {
	discovered := DiscoverDeveloperPaths()
	var existing []string
	seen := make(map[string]bool)

	// Add discovered paths first
	var result []string
	for _, p := range discovered {
		if !seen[p] {
			seen[p] = true
			result = append(result, p)
		}
	}

	// Add existing paths
	for _, p := range strings.Split(currentPath, string(os.PathListSeparator)) {
		cleaned := filepath.Clean(strings.TrimSpace(p))
		if cleaned != "" && !seen[cleaned] {
			seen[cleaned] = true
			existing = append(existing, cleaned)
		}
	}

	result = append(result, existing...)
	// Where "Install" puts servers: listed even while missing, so the first install is found without a restart.
	if home := homeDir(); home != "" {
		for _, dir := range []string{filepath.Join(home, ".local", "bin"), filepath.Join(home, "go", "bin"), filepath.Join(home, ".dotnet", "tools"), filepath.Join(home, ".bun", "bin")} {
			if !seen[dir] && !slices.Contains(existing, dir) {
				result = append(result, dir)
			}
		}
	}
	return strings.Join(result, string(os.PathListSeparator))
}

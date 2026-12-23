package app

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/Mirac61/ayaz/internal/proc"
)

const tsNative = "tsc --lsp --stdio"

// tsCommand picks the server for JavaScript and TypeScript. typescript-language-server needs a tsserver.js,
// which TypeScript 7 no longer has: its own `tsc --lsp` takes over. def is the typescript-language-server command;
// globalTS7 is asked only when the project has no TypeScript of its own.
func tsCommand(root, def string, globalTS7 func() bool) string {
	for dir := root; ; dir = filepath.Dir(dir) {
		modules := filepath.Join(dir, "node_modules")
		pkg := filepath.Join(modules, "typescript")
		if _, err := os.Stat(filepath.Join(pkg, "package.json")); err == nil {
			if _, err := os.Stat(filepath.Join(pkg, "lib", "tsserver.js")); err == nil {
				return def
			}
			bin := filepath.Join(modules, ".bin", "tsc")
			rel, err := filepath.Rel(root, bin)
			if _, serr := os.Stat(bin); err != nil || serr != nil {
				break // no tsc of its own: the one in PATH, if it is new enough
			}
			// relative to the root the server runs in: only ".." and fixed names, so no quoting is needed
			return "." + string(filepath.Separator) + rel + " --lsp --stdio"
		}
		if filepath.Dir(dir) == dir {
			break
		}
	}
	if globalTS7() {
		return tsNative
	}
	return def
}

// globalTS7 reports whether the tsc in PATH is TypeScript 7 or newer.
func globalTS7(shell string) bool {
	out, err := proc.Command(shell, "tsc --version").Output()
	if err != nil {
		return false
	}
	major, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimSpace(string(out)), "Version "), ".")
	n, err := strconv.Atoi(major)
	return err == nil && n >= 7
}

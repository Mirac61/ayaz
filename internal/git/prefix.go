package git

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type prefixEntry struct {
	prefix string
	// dotGit: root had its own .git when the prefix was read.
	dotGit bool
}

// prefixCache maps a root to its prefixEntry.
var prefixCache sync.Map

// showPrefix is `git rev-parse --show-prefix` for root: where root lies below the repository's top, "" at the top,
// with a trailing "/". It is cached per root, as every status asks for it first. Only a hit is cached, so a later
// `git init` is seen, and a root that gets its own .git (a repo inside a folder of another) reads it again.
// shortcut: a .git added in a folder between root and the old top is not noticed until restart.
func showPrefix(root string) (prefix string, ok bool, err error) {
	_, statErr := os.Stat(filepath.Join(root, ".git"))
	dotGit := statErr == nil
	if v, hit := prefixCache.Load(root); hit {
		if e := v.(prefixEntry); e.dotGit == dotGit {
			return e.prefix, true, nil
		}
	}
	out, ok, err := run(root, "rev-parse", "--show-prefix")
	if !ok {
		return "", false, err
	}
	prefix = strings.TrimSuffix(string(out), "\n")
	prefixCache.Store(root, prefixEntry{prefix, dotGit})
	return prefix, true, nil
}

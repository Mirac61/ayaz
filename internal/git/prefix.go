package git

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
)

var prefixCache sync.Map // workspace root -> git rev-parse --show-prefix

// showPrefix caches `git rev-parse --show-prefix` per root and re-checks the `.git` boundary up to the repository top.
func showPrefix(root string) (string, bool, error) {
	if v, hit := prefixCache.Load(root); hit && sameBoundary(root, v.(string)) {
		return v.(string), true, nil
	}
	out, ok, err := run(root, "rev-parse", "--show-prefix")
	if !ok {
		prefixCache.Delete(root)
		return "", false, err
	}
	p := strings.TrimRight(string(out), "\r\n")
	if sameBoundary(root, p) {
		prefixCache.Store(root, p)
	}
	return p, true, nil
}

func sameBoundary(root, prefix string) bool {
	cur := root
	for rem := prefix; rem != ""; {
		if _, err := os.Stat(filepath.Join(cur, ".git")); err == nil {
			return false
		}
		_, after, ok := strings.Cut(rem, "/")
		if !ok || filepath.Dir(cur) == cur {
			return false
		}
		rem, cur = after, filepath.Dir(cur)
	}
	_, err := os.Stat(filepath.Join(cur, ".git"))
	return err == nil
}

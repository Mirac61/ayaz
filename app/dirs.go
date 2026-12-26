package app

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const maxDirsListed = 500

// HomeDir is the user's home folder on the machine this service runs on (the remote one in an SSH window).
func (s *WorkspaceService) HomeDir() string {
	home, _ := os.UserHomeDir()
	return home
}

// SubDirs lists the folders directly inside dir (absolute, or ~ for the home folder) as absolute paths, sorted,
// for the folder switcher to browse. Links to folders count; files and unreadable entries do not.
func (s *WorkspaceService) SubDirs(dir string) ([]string, error) {
	if dir == "~" || strings.HasPrefix(dir, "~/") {
		dir = filepath.Join(s.HomeDir(), dir[1:])
	}
	if !filepath.IsAbs(dir) {
		return nil, os.ErrInvalid
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		p := filepath.Join(dir, e.Name())
		if e.IsDir() {
			out = append(out, p)
		} else if e.Type()&os.ModeSymlink != 0 {
			if fi, err := os.Stat(p); err == nil && fi.IsDir() {
				out = append(out, p)
			}
		}
		if len(out) >= maxDirsListed {
			break
		}
	}
	sort.Strings(out)
	return out, nil
}

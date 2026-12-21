package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Swap is the unsaved text of one buffer (hot exit, M49): written every few seconds while the buffer is dirty,
// offered back when the folder opens again, removed once the buffer is clean.
type Swap struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

// cacheDir is the folder's own place for kind (swap, history) in the user cache, never inside the project.
func cacheDir(kind, root string) (string, error) {
	dir := os.Getenv("AYAZ_CACHE_DIR")
	if dir == "" {
		c, err := os.UserCacheDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(c, "ayaz")
	}
	return filepath.Join(dir, kind, hashName(root)), nil
}

func swapDir(root string) (string, error) { return cacheDir("swap", root) }

func hashName(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:12])
}

// The file name is a hash of the path, so deep paths fit and no path can leave the folder.
func swapFile(root, path string) (string, error) {
	dir, err := swapDir(root)
	return filepath.Join(dir, hashName(path)+".json"), err
}

func writeSwap(root, path, text string) error {
	file, err := swapFile(root, path)
	if err != nil {
		return err
	}
	return putSwap(file, path, text)
}

func putSwap(file, path, text string) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	b, err := json.Marshal(Swap{Path: path, Text: text})
	if err != nil {
		return err
	}
	return writeAtomic(file, b)
}

// writeAtomic goes through a temp file in the target directory, fsync and rename: a crash mid-write must not leave
// half a file in place of a whole one, even when the new file replaces one of the same name.
func writeAtomic(file string, b []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(file), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	return os.Rename(tmp.Name(), file)
}

func readSwap(file string) (Swap, bool) {
	b, err := os.ReadFile(file)
	var s Swap
	ok := err == nil && json.Unmarshal(b, &s) == nil && s.Path != ""
	return s, ok
}

// swapsHolding lists path's swap files that hold exactly text.
func swapsHolding(root, path, text string) ([]string, error) {
	first, err := swapFile(root, path)
	if err != nil {
		return nil, err
	}
	all, err := filepath.Glob(strings.TrimSuffix(first, ".json") + "*.json")
	var out []string
	for _, f := range all {
		if s, ok := readSwap(f); ok && s.Path == path && s.Text == text {
			out = append(out, f)
		}
	}
	return out, err
}

// readSwaps skips files it can't parse: a broken swap is no reason to refuse the others.
func readSwaps(root string) ([]Swap, error) { return readSwapsExcept(root, nil) }

func readSwapsExcept(root string, skip map[string]bool) ([]Swap, error) {
	dir, err := swapDir(root)
	if err != nil {
		return nil, err
	}
	names, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []Swap
	for _, n := range names {
		if !strings.HasSuffix(n.Name(), ".json") {
			continue
		}
		file := filepath.Join(dir, n.Name())
		if sw, ok := readSwap(file); ok && !skip[file] {
			out = append(out, sw)
		}
	}
	return out, nil
}

type swapKey struct{ ws, path string }

// openElsewhere is the swap files another window's workspace is writing right now: not ours to list, take or delete.
// The server build never learns that a tab is gone (a reload is a new window), so there every file counts as left
// behind.
func (s *WorkspaceService) openElsewhere(ws string) map[string]bool {
	if serverBuild {
		return nil
	}
	s.mu.Lock()
	open := map[string]bool{}
	for _, other := range s.windows {
		open[other] = other != ws
	}
	s.mu.Unlock()
	s.swapMu.Lock()
	defer s.swapMu.Unlock()
	files := map[string]bool{}
	for k, f := range s.swapOwn {
		if open[k.ws] {
			files[f] = true
		}
	}
	return files
}

// SwapWrite keeps path's unsaved text; path is workspace-relative. Two windows may show one folder, so a workspace
// writes its own file and never replaces text it has not seen: it takes over a file only when that holds the same text.
func (s *WorkspaceService) SwapWrite(ws, path, text string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	busy := s.openElsewhere(ws)
	s.swapMu.Lock()
	defer s.swapMu.Unlock()
	same, err := swapsHolding(w.Root, path, text)
	if err != nil {
		return err
	}
	key := swapKey{ws, path}
	old := s.swapOwn[key]
	file := old
	if i := slices.IndexFunc(same, func(f string) bool { return !busy[f] }); i >= 0 {
		file = same[i]
	}
	if file == "" {
		if file, err = freeSwapFile(w.Root, path); err != nil {
			return err
		}
	}
	if err := putSwap(file, path, text); err != nil {
		return err
	}
	if s.swapOwn == nil {
		s.swapOwn = map[swapKey]string{}
	}
	s.swapOwn[key] = file
	if old != "" && old != file {
		// our former file holds an older state of this buffer
		if err := os.Remove(old); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// freeSwapFile is the first of path's swap file names that no file has yet.
func freeSwapFile(root, path string) (string, error) {
	file, err := swapFile(root, path)
	if err != nil {
		return "", err
	}
	base := strings.TrimSuffix(file, ".json")
	for n := 1; ; n++ {
		if _, err := os.Lstat(file); errors.Is(err, fs.ErrNotExist) {
			return file, nil
		} else if err != nil {
			return "", err
		}
		file = fmt.Sprintf("%s-%d.json", base, n)
	}
}

// SwapRemove drops the swap this workspace wrote for path, after :w or undo back to the saved text. No swap is fine.
func (s *WorkspaceService) SwapRemove(ws, path string) error {
	if _, err := s.reg.Get(ws); err != nil {
		return err
	}
	s.swapMu.Lock()
	defer s.swapMu.Unlock()
	key := swapKey{ws, path}
	file := s.swapOwn[key]
	if file == "" {
		return nil
	}
	if err := os.Remove(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	delete(s.swapOwn, key)
	return nil
}

// SwapDiscard drops the swaps of path that hold exactly text: the one the user was shown and turned down.
func (s *WorkspaceService) SwapDiscard(ws, path, text string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	busy := s.openElsewhere(ws)
	s.swapMu.Lock()
	defer s.swapMu.Unlock()
	same, err := swapsHolding(w.Root, path, text)
	for _, f := range same {
		if busy[f] {
			continue
		}
		if err := os.Remove(f); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return err
}

// Swaps lists the unsaved texts a previous run of this folder left behind.
func (s *WorkspaceService) Swaps(ws string) ([]Swap, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return readSwapsExcept(w.Root, s.openElsewhere(ws))
}

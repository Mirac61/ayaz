package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"github.com/Mirac61/ayaz/internal/index"
	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/workspace"
)

func (s *WorkspaceService) List(ws, dir string) ([]workspace.Entry, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return w.List(dir)
}

// ReadText takes a workspace-relative path, or an absolute one inside the library roots (LSP jumps, see readLibrary).
func (s *WorkspaceService) ReadText(ws, path string) (workspace.TextFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return workspace.TextFile{}, err
	}
	if filepath.IsAbs(path) {
		return readLibrary(libraryRoots(), path)
	}
	return w.ReadText(path)
}

// Preview reads the start of a workspace file for a picker's preview pane, at most max bytes.
func (s *WorkspaceService) Preview(ws, path string, max int) (workspace.Preview, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return workspace.Preview{}, err
	}
	return w.ReadPreview(path, max)
}

// WriteText returns the new mtime. A stale expectedMtime fails with "file changed on disk".
func (s *WorkspaceService) WriteText(ws, path, content string, expectedMtime int64) (int64, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return 0, err
	}
	old, rerr := readForHistory(w, path)
	textWriteMu.Lock()
	mtime, err := w.WriteText(path, content, expectedMtime)
	textWriteMu.Unlock()
	if err == nil && rerr == nil {
		keepOld(w.Root, path, old.Content, content)
	}
	return mtime, err
}

// readForHistory reads path's current text for the local history. A file over historyMaxSize keeps no history,
// so it is not read at all. A new file has none; the read is outside the lock, so a stalled one blocks only this save.
func readForHistory(w *workspace.Workspace, path string) (workspace.TextFile, error) {
	p, err := w.Resolve(path)
	if err != nil {
		return workspace.TextFile{}, err
	}
	if st, err := os.Stat(p); err == nil && st.Size() > historyMaxSize {
		return workspace.TextFile{}, errHistoryTooBig
	}
	return w.ReadText(path)
}

func (s *WorkspaceService) Create(ws, path string, dir bool) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	return w.Create(path, dir)
}

// WriteNew saves bytes (a pasted image) as a new file; it fails if the path exists. data arrives as base64.
func (s *WorkspaceService) WriteNew(ws, path string, data []byte) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	return w.WriteNew(path, data)
}

func (s *WorkspaceService) Rename(ws, from, to string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	return w.Rename(from, to)
}

func (s *WorkspaceService) Copy(ws, from, to string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	return w.Copy(from, to)
}

func (s *WorkspaceService) Trash(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	return w.Trash(path)
}

// Reveal shows the file in Finder (selected), on Windows in File Explorer, on Linux opens its folder.
func (s *WorkspaceService) Reveal(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	p, err := w.Abs(path)
	if err != nil {
		return err
	}
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", "-R", p).Run()
	case "windows":
		cmd := exec.Command("explorer.exe", "/select,"+p)
		proc.SetHideWindow(cmd)
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { _ = cmd.Wait() }() // reap it: Start alone leaves a zombie
		return nil
	default:
		cmd := exec.Command("xdg-open", filepath.Dir(p))
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { _ = cmd.Wait() }()
		return nil
	}
}

// Find fuzzy-matches workspace paths. The index is built on the first call (K10) and kept;
// ignored=true searches files Git ignores too (Q26). File changes drop it, see changed.
func (s *WorkspaceService) Find(ws, query string, limit int, ignored bool) ([]index.Match, error) {
	ix, _, err := s.index(ws, ignored)
	if err != nil {
		return nil, err
	}
	return ix.Find(query, limit), nil
}

// index returns the workspace's file index, built on first use, and its root.
func (s *WorkspaceService) index(ws string, ignored bool) (*index.Index, string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, "", err
	}
	s.mu.Lock()
	l := s.indexes[indexKey{ws, ignored}]
	if l == nil {
		l = &lazyIndex{}
		s.indexes[indexKey{ws, ignored}] = l
	}
	s.mu.Unlock()
	l.once.Do(func() { l.ix, l.err = index.Build(w.Root, ignored) })
	return l.ix, w.Root, l.err
}

// Rank fuzzy-matches a short list from the frontend (recent files, buffers, commands) with the same matcher.
func (s *WorkspaceService) Rank(items []string, query string, limit int) []index.Match {
	return index.New(items).Find(query, limit)
}

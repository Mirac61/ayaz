package app

import (
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/Mirac61/ayaz/internal/preview"
	"github.com/Mirac61/ayaz/internal/workspace"
)

// The folders whose Vite config may run, in Ayaz's config folder: a project must not be able to trust itself.
const trustFile = "preview-trust.json"

var trustMu sync.Mutex

// previewTarget resolves a component inside the workspace to its real path and its Vite project root.
func (s *WorkspaceService) previewTarget(ws, path string) (w *workspace.Workspace, root, file string, err error) {
	if serverBuild {
		return nil, "", "", errors.New("no Live Preview in a remote window")
	}
	if w, err = s.reg.Get(ws); err != nil {
		return nil, "", "", err
	}
	if file, err = w.Resolve(path); err != nil {
		return nil, "", "", err
	}
	if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() {
		return nil, "", "", errors.New("no such file")
	}
	// case matters, as in preview.mjs
	switch filepath.Ext(file) {
	case ".tsx", ".jsx", ".vue":
	default:
		return nil, "", "", errors.New("not a .tsx, .jsx or .vue file")
	}
	root, err = preview.Root(w.Root, file)
	return w, root, file, err
}

// PreviewTrusted reports whether the user allowed the Vite config of the file's project to run.
func (s *WorkspaceService) PreviewTrusted(ws, path string) (bool, error) {
	_, root, _, err := s.previewTarget(ws, path)
	if err != nil {
		return false, err
	}
	return isTrusted(root)
}

func isTrusted(root string) (bool, error) {
	trustMu.Lock()
	defer trustMu.Unlock()
	roots, err := trustedRoots()
	return slices.Contains(roots, root), err
}

// PreviewTrust remembers that the Vite config of the file's project may run.
func (s *WorkspaceService) PreviewTrust(ws, path string) error {
	_, root, _, err := s.previewTarget(ws, path)
	if err != nil {
		return err
	}
	trustMu.Lock()
	defer trustMu.Unlock()
	roots, err := trustedRoots()
	if err != nil || slices.Contains(roots, root) {
		return err
	}
	dir, err := configDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(append(roots, root), "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, trustFile), b)
}

func trustedRoots() ([]string, error) {
	text, err := readConfig(trustFile)
	if err != nil || text == "" {
		return nil, err
	}
	var roots []string
	err = json.Unmarshal([]byte(text), &roots)
	return roots, err
}

// PreviewStart starts the preview server of the file's project, or reuses it, and returns the URL that shows the file.
func (s *WorkspaceService) PreviewStart(ws, path string) (string, error) {
	// resolved once: the root that was checked is the one that runs
	_, root, file, err := s.previewTarget(ws, path)
	if err != nil {
		return "", err
	}
	trusted, err := isTrusted(root)
	if err != nil {
		return "", err
	}
	if !trusted {
		return "", errors.New("this project is not trusted for Live Preview")
	}
	rel, err := filepath.Rel(root, file)
	if err != nil {
		return "", err
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	srv, started, err := s.previews.Open(ws, root, filepath.Join(cache, "ayaz", "preview"))
	if err != nil {
		return "", err
	}
	if started {
		// tracked like a language server, so closing the workspace and quitting end it
		if !s.trackServer(srv, ws, true) {
			srv.Close()
			return "", workspace.ErrUnknown
		}
		go func() {
			<-srv.Done()
			s.trackServer(srv, ws, false)
		}()
	}
	page, err := srv.Wait()
	if err != nil {
		return "", err
	}
	return page + "?file=" + url.QueryEscape(filepath.ToSlash(rel)), nil
}

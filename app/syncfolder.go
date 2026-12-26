package app

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// Settings sync: settings.json, keymap.json and snippets.json may live in a folder that something else carries between
// computers (iCloud, Dropbox, a dotfiles repo). The folder's path stays in this computer's config folder. The files
// there win over the local ones, which are left as they are and come back when syncing is turned off.
const syncPointer = "sync-folder"

var syncedFiles = []string{"settings.json", "keymap.json", "snippets.json"}

// userDir is where the three files are read and written: the sync folder, or the config folder when there is none or it
// is not there right now (an unmounted drive).
func userDir() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	if synced := syncFolder(dir); synced != "" {
		if st, err := os.Stat(synced); err == nil && st.IsDir() {
			return synced, nil
		}
	}
	return dir, nil
}

func syncFolder(dir string) string {
	b, err := os.ReadFile(filepath.Join(dir, syncPointer))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// SyncFolder returns the chosen folder, "" when settings stay on this computer.
func (ConfigService) SyncFolder() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return syncFolder(dir), nil
}

// SetSyncFolder moves the three files' home to path ("~/…" or absolute), "" back to this computer. A file the folder
// lacks is copied there, so the first computer fills it.
func (ConfigService) SetSyncFolder(path string) error {
	textWriteMu.Lock()
	defer textWriteMu.Unlock()
	dir, err := configDir()
	if err != nil {
		return err
	}
	path = strings.TrimSpace(path)
	if path == "" {
		if err := os.Remove(filepath.Join(dir, syncPointer)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		stopSyncWatch()
	} else {
		if rest, ok := strings.CutPrefix(path, "~/"); ok {
			home, err := os.UserHomeDir()
			if err != nil {
				return err
			}
			path = filepath.Join(home, rest)
		}
		if !filepath.IsAbs(path) {
			return errors.New("sync folder: give an absolute path")
		}
		if st, err := os.Stat(path); err != nil || !st.IsDir() {
			return errors.New("sync folder: not a folder: " + path)
		}
		for _, name := range syncedFiles {
			if err := copyIfMissing(filepath.Join(dir, name), filepath.Join(path, name)); err != nil {
				return err
			}
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
		if err := writeAtomic(filepath.Join(dir, syncPointer), []byte(path+"\n")); err != nil {
			return err
		}
		watchSync(path)
	}
	for _, name := range syncedFiles {
		configChanged(name)
	}
	return nil
}

// copyIfMissing never replaces a file; a missing source is nothing to copy.
func copyIfMissing(from, to string) error {
	b, err := os.ReadFile(from)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := os.Stat(to); err == nil {
		return nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(to), ".sync-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Link(tmpPath, to); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return nil
		}
		if errors.Is(err, errors.ErrUnsupported) || errors.Is(err, syscall.ENOTSUP) || errors.Is(err, syscall.EOPNOTSUPP) || errors.Is(err, syscall.EPERM) {
			f, oerr := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
			if errors.Is(oerr, fs.ErrExist) {
				return nil
			}
			if oerr != nil {
				return oerr
			}
			_, werr := f.Write(b)
			return errors.Join(werr, f.Sync(), f.Close())
		}
		return err
	}
	cleanup = false
	return os.Remove(tmpPath)
}

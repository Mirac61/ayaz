package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/remote"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	remoteFoldersFile = "remote-folders.json"
	maxRemoteFolders  = 20
)

// RemoteFolder is a recently opened SSH remote folder stored locally in configDir().
type RemoteFolder struct {
	Host string `json:"host"`
	Root string `json:"root"`
	Name string `json:"name"`
	At   int64  `json:"at"`
}

var remoteFoldersMu sync.Mutex

func remoteFoldersPath() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, remoteFoldersFile), nil
}

func remoteFolderName(root string) string {
	clean := strings.TrimRight(root, "/")
	name := path.Base(clean)
	if name == "" || name == "." || name == "/" {
		return root
	}
	return name
}

func loadRemoteFoldersLocked(p string) []RemoteFolder {
	b, err := os.ReadFile(p)
	if err != nil {
		return []RemoteFolder{}
	}
	var out []RemoteFolder
	if json.Unmarshal(b, &out) != nil {
		return []RemoteFolder{}
	}
	if out == nil {
		return []RemoteFolder{}
	}
	return out
}

func saveRemoteFoldersLocked(p string, list []RemoteFolder) error {
	dir := filepath.Dir(p)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".remote-folders-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, p); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

// RememberRemoteFolder records a remote folder in the local history file so the Start Hub lists it across origins.
func RememberRemoteFolder(host, root string) error {
	if host == "" || root == "" {
		return nil
	}
	if _, _, err := remote.ParseTarget(host + ":" + root); err != nil {
		return err
	}
	p, err := remoteFoldersPath()
	if err != nil {
		return err
	}
	remoteFoldersMu.Lock()
	defer remoteFoldersMu.Unlock()
	prev := loadRemoteFoldersLocked(p)
	next := make([]RemoteFolder, 0, len(prev)+1)
	next = append(next, RemoteFolder{
		Host: host,
		Root: root,
		Name: remoteFolderName(root),
		At:   time.Now().UnixMilli(),
	})
	for _, f := range prev {
		if f.Host == host && f.Root == root {
			continue
		}
		next = append(next, f)
		if len(next) >= maxRemoteFolders {
			break
		}
	}
	return saveRemoteFoldersLocked(p, next)
}

// RecentRemoteFolders returns the locally persisted list of recent SSH remote folders.
func (s *WorkspaceService) RecentRemoteFolders() []RemoteFolder {
	p, err := remoteFoldersPath()
	if err != nil {
		return []RemoteFolder{}
	}
	remoteFoldersMu.Lock()
	defer remoteFoldersMu.Unlock()
	return loadRemoteFoldersLocked(p)
}

// ForgetRemoteFolder removes an entry from the local recent remote folders list.
func (s *WorkspaceService) ForgetRemoteFolder(host, root string) error {
	p, err := remoteFoldersPath()
	if err != nil {
		return err
	}
	remoteFoldersMu.Lock()
	defer remoteFoldersMu.Unlock()
	prev := loadRemoteFoldersLocked(p)
	next := make([]RemoteFolder, 0, len(prev))
	for _, f := range prev {
		if f.Host == host && f.Root == root {
			continue
		}
		next = append(next, f)
	}
	return saveRemoteFoldersLocked(p, next)
}

// OpenRemoteFolder starts an SSH tunnel to host:root and opens a native remote window.
func (s *WorkspaceService) OpenRemoteFolder(host, root string) error {
	target := host + ":" + root
	if _, _, err := remote.ParseTarget(target); err != nil {
		return err
	}
	sess, err := remote.Start(context.Background(), remote.Config{
		Target:  target,
		Version: AppVersion,
	})
	if err != nil {
		return err
	}
	_ = RememberRemoteFolder(host, root)
	if a := application.Get(); a != nil {
		OpenRemoteWindow(a, sess, sess.LocalURL, host, root)
		return nil
	}
	CloseRemoteSession(sess)
	return errors.New("application is not running")
}

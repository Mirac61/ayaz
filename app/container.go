package app

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/Mirac61/ayaz/internal/devcontainer"
	"github.com/Mirac61/ayaz/internal/remote"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// The folder and configuration the user allowed, with the hash of what they were shown; in Ayaz's config folder, so a
// project (or its container, which can write the folder) cannot allow itself.
const containerTrustFile = "container-trust.json"

var (
	containerMu     sync.Mutex
	containerCancel context.CancelFunc  // the start that is running
	containerOpen   = map[string]bool{} // folders with a container window
)

// ContainerPlan is one devcontainer.json of a workspace and what opening it would do.
type ContainerPlan struct {
	devcontainer.Plan
	Trusted bool `json:"trusted"`
}

func (s *WorkspaceService) containerDir(ws string) (string, error) {
	// the container's own window runs a server build: nothing there may reach this computer's Docker
	if serverBuild {
		return "", errors.New("not available in a remote window")
	}
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(w.Root)
}

// ContainerConfigs lists the workspace's devcontainer.json files.
func (s *WorkspaceService) ContainerConfigs(ws string) ([]string, error) {
	dir, err := s.containerDir(ws)
	if err != nil {
		return nil, err
	}
	return devcontainer.Configs(dir), nil
}

func containerTrust() (map[string]string, error) {
	out := map[string]string{}
	text, err := readConfig(containerTrustFile)
	if err != nil || text == "" {
		return out, err
	}
	return out, json.Unmarshal([]byte(text), &out)
}

// ContainerInspect says what opening config would do; nothing of the project runs.
func (s *WorkspaceService) ContainerInspect(ws, config string) (ContainerPlan, error) {
	dir, err := s.containerDir(ws)
	if err != nil {
		return ContainerPlan{}, err
	}
	plan, err := devcontainer.Inspect(context.Background(), dir, config)
	if err != nil {
		return ContainerPlan{}, err
	}
	trust, err := containerTrust()
	return ContainerPlan{plan, trust[dir+"|"+config] == plan.Hash}, err
}

// ContainerOpen starts the container and opens its window. hash is that of the plan the user saw or allowed before.
func (s *WorkspaceService) ContainerOpen(ws, config, hash string, rebuild bool) ([]string, error) {
	dir, err := s.containerDir(ws)
	if err != nil {
		return nil, err
	}
	a := application.Get()
	return startContainer(a, dir, config, hash, rebuild, progress{a})
}

// progress sends the CLI's build output to the windows.
type progress struct{ a *application.App }

func (p progress) Write(b []byte) (int, error) {
	if line := strings.TrimSpace(string(b)); line != "" && p.a != nil {
		p.a.Event.Emit("container:output", line[strings.LastIndexByte(line, '\n')+1:])
	}
	return len(b), nil
}

// ContainerCancel stops the start that is running.
func (s *WorkspaceService) ContainerCancel() {
	containerMu.Lock()
	defer containerMu.Unlock()
	if containerCancel != nil {
		containerCancel()
	}
}

func startContainer(a *application.App, dir, config, hash string, rebuild bool, log io.Writer) ([]string, error) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	containerMu.Lock()
	switch {
	case containerCancel != nil:
		containerMu.Unlock()
		return nil, errors.New("a container is already starting")
	case containerOpen[dir]:
		// a rebuild would pull the server away under unsaved files
		containerMu.Unlock()
		return nil, errors.New("close this folder's container window first")
	}
	containerCancel = cancel
	containerMu.Unlock()
	defer func() {
		containerMu.Lock()
		containerCancel = nil
		containerMu.Unlock()
	}()

	sess, err := openContainer(ctx, dir, config, hash, rebuild, log)
	if err != nil {
		return nil, err
	}
	containerMu.Lock()
	containerOpen[dir] = true
	containerMu.Unlock()
	OpenRemoteWindow(a, closeFunc(func() error {
		containerMu.Lock()
		delete(containerOpen, dir)
		containerMu.Unlock()
		return sess.Close()
	}), sess.LocalURL+"&kind=container", filepath.Base(dir), sess.Folder)
	return sess.Warnings, nil
}

type closeFunc func() error

func (c closeFunc) Close() error { return c() }

// openContainer checks the consent against the files as they are now, remembers it and starts the container.
func openContainer(ctx context.Context, dir, config, hash string, rebuild bool, log io.Writer) (*devcontainer.Session, error) {
	plan, err := devcontainer.Inspect(ctx, dir, config)
	if err != nil {
		return nil, err
	}
	if plan.Hash != hash {
		return nil, errors.New("the dev container configuration changed, open it again to see what it does now")
	}
	trust, err := containerTrust()
	if err != nil {
		return nil, err
	}
	sess, err := devcontainer.Start(ctx, devcontainer.Options{
		Dir: dir, Config: config, Rebuild: rebuild, Log: log,
		Server: remote.Config{Version: AppVersion},
		// shortcut: a build without a release has no server to download; point this at one built with -tags server
		Binary: os.Getenv("AYAZ_SERVER_BINARY"),
	})
	if err != nil {
		return nil, err
	}
	trust[dir+"|"+config] = hash
	b, err := json.MarshalIndent(trust, "", "  ")
	if err != nil {
		_ = sess.Close()
		return nil, err
	}
	conf, err := configDir()
	if err != nil {
		_ = sess.Close()
		return nil, err
	}
	if err := os.MkdirAll(conf, 0o700); err != nil {
		_ = sess.Close()
		return nil, err
	}
	if err := writeAtomic(filepath.Join(conf, containerTrustFile), b); err != nil {
		_ = sess.Close()
		return nil, err
	}
	return sess, nil
}

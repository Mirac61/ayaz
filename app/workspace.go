package app

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/Mirac61/ayaz/internal/git"
	"github.com/Mirac61/ayaz/internal/index"
	"github.com/Mirac61/ayaz/internal/preview"
	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/pty"
	"github.com/Mirac61/ayaz/internal/watch"
	"github.com/Mirac61/ayaz/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// WorkspaceService is the frontend's door to files. Every call names its workspace ID, Go checks it against the registry.
type WorkspaceService struct {
	configMu sync.Mutex
	// Config's answer
	config *Info

	reg  *workspace.Registry
	args []string
	// emitted, when set, gets the events instead of the app: tests listen to them without a running Wails app.
	emitted func(name string, data any)

	mu          sync.Mutex
	indexes     map[indexKey]*lazyIndex
	terms       map[*pty.Session]string       // running shells → workspace ("" for spike views), hung up on Close and quit
	ptySessions map[string]*ptyEntry          // persistent shells keyed by ptyId for reattach across disconnects
	servers     map[closer]string             // running language servers and debug adapters → workspace, stopped on Close and quit
	watches     map[string]context.CancelFunc // workspace → its watcher
	windows     map[uint]string               // window ID → its workspace (ADR-0014)
	closing     map[uint]bool                 // windows the frontend allowed to close (nothing unsaved)
	startup     map[uint]*startOpen           // new window → the file it opens with (`ayaz file`), see open.go
	waits       map[int]*wait                 // `ayaz --wait` calls still waiting for their file to close
	nextWait    int

	previews preview.Servers // Live Preview, one per workspace and project root

	swapMu  sync.Mutex         // guards swapOwn and the choice of a swap file
	swapOwn map[swapKey]string // the swap file each workspace writes per path
}

// closer is a running child process the service ends with its workspace: a language server, a debug adapter or a
// preview server.
type closer interface{ Close() }

type indexKey struct {
	ws      string
	ignored bool
}

type lazyIndex struct {
	once sync.Once
	ix   *index.Index
	err  error
}

type Info struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Root string `json:"root"` // absolute; a key for per-folder state like recent files
}

// NewWorkspaceService takes the CLI arguments: `ayaz <folder>` or `ayaz --workspace <folder>`.
func NewWorkspaceService(args []string) *WorkspaceService {
	return &WorkspaceService{
		reg: workspace.NewRegistry(), args: args, indexes: map[indexKey]*lazyIndex{},
		terms: map[*pty.Session]string{}, ptySessions: map[string]*ptyEntry{}, servers: map[closer]string{}, watches: map[string]context.CancelFunc{},
		windows: map[uint]string{}, closing: map[uint]bool{}, startup: map[uint]*startOpen{}, waits: map[int]*wait{},
	}
}

// Initial opens the folder from the command line, nil if there was none. New windows don't ask (ADR-0014).
func (s *WorkspaceService) Initial(ctx context.Context) (*Info, error) {
	s.mu.Lock()
	p := s.startup[windowID(ctx)]
	s.mu.Unlock()
	if p != nil { // `ayaz file`: the file's project
		info, err := s.Open(ctx, p.root)
		if info != nil {
			p.ev.WS = info.ID
		}
		return info, err
	}
	if dir := folderArg(s.args); dir != "" {
		return s.Open(ctx, dir)
	}
	return nil, nil
}

// OpenDialog asks for a folder with the native dialog, nil if cancelled.
func (s *WorkspaceService) OpenDialog(ctx context.Context) (*Info, error) {
	dir, err := application.Get().Dialog.OpenFile().
		CanChooseDirectories(true).CanChooseFiles(false).CanCreateDirectories(true).
		SetTitle("Open folder").PromptForSingleSelection()
	if err != nil || dir == "" {
		return nil, err
	}
	return s.Open(ctx, dir)
}

// Scratch opens the notes folder next to settings.json, created on first use: the editor without a project.
func (s *WorkspaceService) Scratch(ctx context.Context) (*Info, error) {
	dir, err := configDir()
	if err != nil {
		return nil, err
	}
	dir = filepath.Join(dir, "scratch")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return s.Open(ctx, dir)
}

// Clone prompts for a parent destination folder, clones the git repository from repoURL into a subfolder, and opens it.
func (s *WorkspaceService) Clone(ctx context.Context, repoURL string) (*Info, error) {
	repoURL = strings.TrimSpace(repoURL)
	if repoURL == "" {
		return nil, fmt.Errorf("empty repository URL")
	}
	// Convert shorthand like "owner/repo" to "https://github.com/owner/repo.git"
	if !strings.Contains(repoURL, "://") && !strings.HasPrefix(repoURL, "git@") && strings.Count(repoURL, "/") == 1 {
		repoURL = "https://github.com/" + repoURL + ".git"
	}
	base := filepath.Base(strings.TrimSuffix(repoURL, ".git"))
	if base == "" || base == "/" || base == "." {
		base = "repo"
	}

	app := application.Get()
	if app == nil || app.Dialog == nil {
		return nil, fmt.Errorf("no dialog support")
	}
	parentDir, err := app.Dialog.OpenFile().
		CanChooseDirectories(true).CanChooseFiles(false).CanCreateDirectories(true).
		SetTitle("Select destination folder for " + base).PromptForSingleSelection()
	if err != nil || parentDir == "" {
		return nil, err
	}

	targetDir := filepath.Join(parentDir, base)
	cmd := proc.ToolContext(ctx, "git", "clone", repoURL, targetDir)
	proc.SetHideWindow(cmd)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("git clone failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}

	return s.Open(ctx, targetDir)
}

// Config is the config folder as a workspace, for the Settings tab. No window owns it (an open with ctx would rebind
// the calling window's close to it), so all windows share it and it lasts as long as the app.
func (s *WorkspaceService) Config() (*Info, error) {
	s.configMu.Lock()
	dir, err := ConfigService{}.Folder()
	if err != nil {
		s.configMu.Unlock()
		return nil, err
	}
	if abs, err := filepath.Abs(dir); err == nil {
		dir = abs
	}
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	if s.config != nil && s.config.Root == dir {
		cur := s.config
		s.configMu.Unlock()
		return cur, nil
	}
	next, err := s.Open(context.Background(), dir)
	if err != nil {
		s.configMu.Unlock()
		return nil, err
	}
	old := s.config
	s.config = next
	s.configMu.Unlock()
	if old != nil {
		s.Close(old.ID)
	}
	return next, nil
}

// Open registers the folder as a workspace of the calling window and starts watching it.
func (s *WorkspaceService) Open(ctx context.Context, root string) (*Info, error) {
	w, err := s.reg.Open(root)
	if err != nil {
		return nil, err
	}
	wctx, cancel := context.WithCancel(context.Background())
	s.mu.Lock()
	s.watches[w.ID] = cancel
	s.mu.Unlock()
	// Off the critical path: on Linux, inotify walks every folder first.
	go func() {
		if err := watch.Start(wctx, w.Root, func(b watch.Batch) { s.changed(w.ID, b) }); err != nil {
			log.Printf("watch %s: %v", w.Root, err)
		}
	}()
	go git.Watch(wctx, w.Root, func() { s.emit("git:changed", GitChange{WS: w.ID}) })
	s.bindWindow(ctx, w.ID)
	return &Info{ID: w.ID, Name: filepath.Base(w.Root), Root: w.Root}, nil
}

// Close tears a workspace down: watcher, indexes, shells and language servers, then the ID itself.
// The frontend calls it when switching folders; closing a window calls it too.
func (s *WorkspaceService) Close(ws string) {
	s.mu.Lock()
	if cancel := s.watches[ws]; cancel != nil {
		cancel()
	}
	delete(s.watches, ws)
	delete(s.indexes, indexKey{ws, false})
	delete(s.indexes, indexKey{ws, true})
	s.mu.Unlock()
	s.configMu.Lock()
	if s.config != nil && s.config.ID == ws {
		s.config = nil
	}
	s.configMu.Unlock()
	// The registry goes first: trackServer refuses a server of an unknown workspace, so one that registers after
	// the stop snapshot below can only have registered before the workspace vanished, and the snapshot sees it.
	s.reg.Close(ws)
	s.stop(func(w string) bool { return w == ws })
}

// FsChange is the "fs:changed" event payload.
type FsChange struct {
	WS string `json:"ws"`
	watch.Batch
}

// changed drops the file indexes, so the next Find rebuilds them, and tells the frontend.
// shortcut: a rebuild per batch instead of patching the index; fine while K10 holds, patch it if big repos lag.
func (s *WorkspaceService) changed(ws string, b watch.Batch) {
	s.mu.Lock()
	delete(s.indexes, indexKey{ws, false})
	delete(s.indexes, indexKey{ws, true})
	s.mu.Unlock()
	s.emit("fs:changed", FsChange{WS: ws, Batch: b})
}

// GitChange is the "git:changed" event payload: HEAD, the index or the reflog moved (a commit, checkout, stage).
type GitChange struct {
	WS string `json:"ws"`
}

func (s *WorkspaceService) emit(name string, data any) {
	if s.emitted != nil {
		s.emitted(name, data)
	} else if a := application.Get(); a != nil {
		a.Event.Emit(name, data)
	}
}

func folderArg(args []string) string {
	for i, a := range args {
		if a == "--workspace" && i+1 < len(args) {
			return args[i+1]
		}
		if len(a) > 0 && a[0] != '-' && (i == 0 || args[i-1] != "--workspace") {
			return a
		}
	}
	return ""
}

// Registry is shared with the /fs/ middleware so it serves exactly the folders the frontend opened.
func (s *WorkspaceService) Registry() *workspace.Registry { return s.reg }

// ActiveSessions returns the number of running shells, language servers, debug adapters, agents, and commands.
func (s *WorkspaceService) ActiveSessions() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.terms) + len(s.servers)
}

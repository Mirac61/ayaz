package app

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode"

	"github.com/Mirac61/ayaz/internal/git"
	"github.com/Mirac61/ayaz/internal/index"
	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/pty"
	"github.com/Mirac61/ayaz/internal/watch"
	"github.com/Mirac61/ayaz/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// WorkspaceService is the frontend's door to files. Every call names its workspace ID, Go checks it against the registry.
type WorkspaceService struct {
	reg  *workspace.Registry
	args []string
	// emitted, when set, gets the events instead of the app: tests listen to them without a running Wails app.
	emitted func(name string, data any)

	mu       sync.Mutex
	indexes  map[indexKey]*lazyIndex
	terms    map[*pty.Session]string       // running shells → workspace ("" for spike views), hung up on Close and quit
	servers  map[closer]string             // running language servers and debug adapters → workspace, stopped on Close and quit
	watches  map[string]context.CancelFunc // workspace → its watcher
	windows  map[uint]string               // window ID → its workspace (ADR-0014)
	closing  map[uint]bool                 // windows the frontend allowed to close (nothing unsaved)
	startup  map[uint]*startOpen           // new window → the file it opens with (`ayaz file`), see open.go
	waits    map[int]*wait                 // `ayaz --wait` calls still waiting for their file to close
	nextWait int
}

// closer is a running child process the service ends with its workspace: a language server or a debug adapter.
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
		terms: map[*pty.Session]string{}, servers: map[closer]string{}, watches: map[string]context.CancelFunc{},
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
	// The registry goes first: trackServer refuses a server of an unknown workspace, so one that registers after
	// the stop snapshot below can only have registered before the workspace vanished, and the snapshot sees it.
	s.reg.Close(ws)
	s.stop(func(w string) bool { return w == ws })
}

// bindWindow ties ws to the calling window. Its first workspace hooks the window: a close asks the frontend first
// ("app:close-request", unsaved buffers), and a close that goes through tears the workspace down.
// No window in the server build and in tests.
func (s *WorkspaceService) bindWindow(ctx context.Context, ws string) {
	win, _ := ctx.Value(application.WindowKey).(application.Window)
	if win == nil {
		return
	}
	id := win.ID()
	s.mu.Lock()
	_, hooked := s.windows[id]
	s.windows[id] = ws
	s.mu.Unlock()
	if hooked {
		return
	}
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if cur, ask := s.closeRequest(id); ask {
			e.Cancel()
			win.EmitEvent("app:close-request", cur) // events reach every window: the payload says whose it is
		}
	})
	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		if dir, ok := treeDrop(e); ok {
			s.mu.Lock()
			ws := s.windows[id]
			s.mu.Unlock()
			go s.importDropped(ws, dir, e.Context().DroppedFiles())
		}
	})
	win.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) { s.windowClosed(id) })
}

// windowClosed tears down what window id held. closing[id] stays set: on Linux the last window's close calls
// ShouldQuit while the window is still listed, and this listener may have run before that (Wails starts listeners in
// goroutines). A cleared flag made ShouldQuit count the dying window as open, so the app never quit.
func (s *WorkspaceService) windowClosed(id uint) {
	s.mu.Lock()
	ws := s.windows[id]
	delete(s.windows, id)
	s.closing[id] = true
	s.mu.Unlock()
	s.releaseWaits(id)
	s.Close(ws)
}

// closeRequest decides what a close of window id means: ask is false once CloseWindow let it through, otherwise the
// frontend is asked about ws, the window's current workspace. It is not the one the window was hooked with: switching
// folders rebinds the window, and the frontend only answers for the workspace it shows now.
func (s *WorkspaceService) closeRequest(id uint) (ws string, ask bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.windows[id], !s.closing[id]
}

// ShouldQuit runs on Cmd+Q. It quits only once no window is left; otherwise each window with a workspace gets the
// same "app:close-request" as its close button (unsaved buffers stop it), the others close right away.
// The app then quits after the last window (macOS: ApplicationShouldTerminateAfterLastWindowClosed; Linux asks
// ShouldQuit itself when the last window goes).
func (s *WorkspaceService) ShouldQuit() bool {
	a := application.Get()
	open := 0
	for _, win := range a.Window.GetAll() {
		s.mu.Lock()
		ws, hooked := s.windows[win.ID()]
		closing := s.closing[win.ID()]
		s.mu.Unlock()
		if closing {
			continue
		}
		open++
		if hooked {
			win.EmitEvent("app:close-request", ws)
		} else {
			win.Close()
		}
	}
	return open == 0
}

// CloseWindow closes the calling window; the frontend calls it once nothing is unsaved (or the user forced it).
// Without a window (server build) it does nothing.
func (s *WorkspaceService) CloseWindow(ctx context.Context) {
	win, _ := ctx.Value(application.WindowKey).(application.Window)
	if win == nil {
		return
	}
	s.mu.Lock()
	s.closing[win.ID()] = true
	s.mu.Unlock()
	win.Close()
}

// SetAppearance makes the calling window's native backdrop light or dark, to match the theme; nil follows the system,
// so a "follow system" theme keeps receiving prefers-color-scheme changes. Without a window (server build) it does nothing.
func (s *WorkspaceService) SetAppearance(ctx context.Context, light *bool) {
	if win, _ := ctx.Value(application.WindowKey).(application.Window); win != nil {
		setWindowLight(win, light)
	}
}

const maxWindowTitleRunes = 256

func sanitizeWindowTitle(title string) string {
	var b strings.Builder
	b.Grow(min(len(title), maxWindowTitleRunes*4))
	n := 0
	for _, r := range strings.ToValidUTF8(title, "") {
		if unicode.IsControl(r) || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) || r == 0x200e || r == 0x200f || r == 0x061c {
			continue
		}
		b.WriteRune(r)
		if n++; n >= maxWindowTitleRunes {
			break
		}
	}
	cleaned := strings.TrimSpace(b.String())
	if cleaned == "" {
		return "Ayaz"
	}
	return cleaned
}

// SetTitle sets the calling window's title (Mission Control, the Window menu, Alt-Tab). Without a window (server build) it does nothing.
func (s *WorkspaceService) SetTitle(ctx context.Context, title string) {
	if win, _ := ctx.Value(application.WindowKey).(application.Window); win != nil {
		win.SetTitle(sanitizeWindowTitle(title))
	}
}

// NewWindow opens another window on the welcome screen.
func (s *WorkspaceService) NewWindow() { NewWindow(application.Get(), "", "/?new") }

// NewWindow opens a window at url with the app's window options; name "" gets Wails' "window-<id>".
func NewWindow(a *application.App, name, url string) *application.WebviewWindow {
	opts := application.WebviewWindowOptions{
		Name:   name,
		Title:  "Ayaz",
		Width:  1200,
		Height: 800,
		// Always translucent: the stylesheet's surfaces are opaque until "glass" (or the Toggle transparency command) makes
		// them see-through, so the mode switches live. Clear until the first paint, which is bg-0 anyway.
		BackgroundType:   application.BackgroundTypeTranslucent,
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		// A hidden macOS titlebar with native traffic lights. No InvisibleTitleBarHeight: it drags the window on every
		// press in that band, also on the file names of the top line. shell.css marks the empty parts as draggable.
		Mac: application.MacWindow{TitleBar: application.MacTitleBarHidden, Backdrop: application.MacBackdropTranslucent},
		// Acrylic gives the transparent client area a blurred material. The default Auto left it a raw transparent
		// hole on Windows 11; Windows 10 falls back to Wails' blur-behind for the same effect.
		Windows:        application.WindowsWindow{BackdropType: application.Acrylic},
		URL:            url,
		EnableFileDrop: true,
	}
	win := a.Window.NewWithOptions(opts)
	win.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) { UncapFrameRate(win) })
	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		attrs := map[string]string{}
		if t := e.Context().DropTargetDetails(); t != nil {
			attrs = t.Attributes
		}
		if ws, ok := agentDropWS(attrs); ok {
			// the agent panel takes the files as links; nothing is copied and nothing opens. Events reach every
			// window, so the payload says whose drop it is (like app:close-request).
			win.EmitEvent("agent:dropped", AgentDrop{WS: ws, Paths: e.Context().DroppedFiles()})
			return
		}
		if ws, ok := markdownDropWS(attrs); ok && allImages(e.Context().DroppedFiles()) {
			// pictures dropped on a Markdown editor go to assets/ next to the file, with a link at the cursor
			win.EmitEvent("md:dropped", MarkdownDrop{WS: ws, Paths: e.Context().DroppedFiles()})
			return
		}
		if _, ok := treeDrop(e); !ok { // the file tree's drops copy, see bindWindow
			go openDropped(e.Context().DroppedFiles())
		}
	})
	return win
}

// agentDropWS is the workspace of a drop on the agent panel: the panel carries data-drop-agent with its workspace
// (its value is the workspace root, like the tree's data-drop-dir; events reach every window, so the payload must say
// whose drop it is).
func agentDropWS(attrs map[string]string) (ws string, ok bool) {
	ws, ok = attrs["data-drop-agent"]
	return ws, ok
}

// markdownDropWS is the workspace of a drop on a Markdown editor: the editor carries data-drop-md with its workspace.
func markdownDropWS(attrs map[string]string) (ws string, ok bool) {
	ws, ok = attrs["data-drop-md"]
	return ws, ok
}

// allImages reports whether every dropped path is a picture the Markdown view can show. Anything else opens as before.
func allImages(paths []string) bool {
	for _, p := range paths {
		switch strings.ToLower(filepath.Ext(p)) {
		case ".png", ".jpg", ".jpeg", ".gif", ".webp":
		default:
			return false
		}
	}
	return len(paths) > 0
}

// MarkdownDrop is the "md:dropped" payload: pictures dropped on a Markdown editor of workspace WS, by absolute path.
type MarkdownDrop struct {
	WS    string   `json:"ws"`
	Paths []string `json:"paths"`
}

// treeDrop is the workspace folder a drop on the file tree goes to: its rows and the tree carry data-drop-dir.
func treeDrop(e *application.WindowEvent) (dir string, ok bool) {
	if t := e.Context().DropTargetDetails(); t != nil {
		dir, ok = t.Attributes["data-drop-dir"]
	}
	return dir, ok
}

// DropEvent is the "app:dropped" payload: the workspace paths a drop on the file tree created, and what failed. ID is
// the drop's, the same its DropProgress events carry.
type DropEvent struct {
	WS     string   `json:"ws"`
	ID     int64    `json:"id"`
	Paths  []string `json:"paths"`
	Errors []string `json:"errors"`
}

// AgentDrop is the "agent:dropped" payload: the files dropped on the agent panel of workspace WS, by absolute path.
type AgentDrop struct {
	WS    string   `json:"ws"`
	Paths []string `json:"paths"`
}

// DropProgress is the "app:drop-progress" payload while a big drop is copied: bytes done of total over all its items,
// Name is the item being copied. ID is one per drop, so several drops at once do not overwrite each other.
type DropProgress struct {
	WS    string `json:"ws"`
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Done  int64  `json:"done"`
	Total int64  `json:"total"`
}

// Drops smaller than this are done before a percentage could be read; bigger ones report at most every progressEvery.
const (
	progressFrom  = 16 << 20
	progressEvery = 200 * time.Millisecond
)

var dropSeq atomic.Int64

// importDropped copies files dropped on the tree into the workspace folder dir; the tree shows them by the watcher.
func (s *WorkspaceService) importDropped(ws, dir string, srcs []string) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return
	}
	id := dropSeq.Add(1)
	ev := DropEvent{WS: ws, ID: id}
	sizes := make([]int64, len(srcs))
	var done, total int64
	for i, src := range srcs {
		sizes[i] = workspace.Size(src)
		total += sizes[i]
	}
	// Decided once, so a drop that shrinks below it after a failed item does not go quiet half way.
	report := total >= progressFrom
	var last time.Time
	for i, src := range srcs {
		var add func(int)
		if report {
			add = func(n int) {
				done += int64(n)
				if time.Since(last) >= progressEvery {
					last = time.Now()
					s.emit("app:drop-progress", DropProgress{WS: ws, ID: id, Name: filepath.Base(src), Done: done, Total: total})
				}
			}
		}
		before := done
		if rel, err := w.Import(src, dir, add); err != nil {
			ev.Errors = append(ev.Errors, err.Error())
			// The failed copy was removed again: its bytes neither count as done nor are left to do.
			done, total, last = before, total-sizes[i], time.Time{}
		} else {
			ev.Paths = append(ev.Paths, rel)
		}
	}
	s.emit("app:dropped", ev)
}

// openDropped opens dropped files like `ayaz file` does, through the app's own socket: the window that has the file's
// folder shows it, otherwise a new one opens. Folders are skipped.
func openDropped(paths []string) {
	for _, p := range paths {
		if fi, err := os.Stat(p); err == nil && fi.Mode().IsRegular() {
			SendOpen(SocketPath(), OpenRequest{Path: p})
		}
	}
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

// FolderSummary is branch, upstream distance and changed paths of a folder that is not open, for the start page.
func (s *WorkspaceService) FolderSummary(root string) (git.Summary, error) {
	return git.Summarize(root)
}

// GitBranch is the folder's branch, a short SHA when detached, "" outside a repository.
func (s *WorkspaceService) GitBranch(ws string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.Branch(w.Root)
}

// GitStatus is each changed, untracked or ignored path's state for the tree (see git.Status).
func (s *WorkspaceService) GitStatus(ws string) (map[string]string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Status(w.Root)
}

// GitDetailedStatus returns detailed info for each changed file.
func (s *WorkspaceService) GitDetailedStatus(ws string) ([]git.FileStatus, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.StatusDetailed(w.Root)
}

// GitStageFile stages a single file in the index.
func (s *WorkspaceService) GitStageFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.StageFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUnstageFile unstages a single file from the index.
func (s *WorkspaceService) GitUnstageFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.UnstageFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitSnapshot is a tree object of the working tree as it is now, "" outside a repository (see git.Snapshot).
func (s *WorkspaceService) GitSnapshot(ws string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.Snapshot(w.Root)
}

// GitChangedSince lists the files that differ from an earlier GitSnapshot.
func (s *WorkspaceService) GitChangedSince(ws, snap string) ([]git.Change, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.ChangedSince(w.Root, snap)
}

// GitRestoreFile puts a file back as it was in an earlier GitSnapshot.
func (s *WorkspaceService) GitRestoreFile(ws, snap, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.RestoreFile(w.Root, snap, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitDiscardFile discards changes to a file (reverts to HEAD or removes if untracked).
func (s *WorkspaceService) GitDiscardFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.DiscardFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitStageAll stages all changes in the repository.
func (s *WorkspaceService) GitStageAll(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.StageAll(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUnstageAll unstages all staged changes in the repository.
func (s *WorkspaceService) GitUnstageAll(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.UnstageAll(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitCommit creates a new git commit with message from staged changes.
func (s *WorkspaceService) GitCommit(ws, msg string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Commit(w.Root, msg); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUpstream reports the branch and its distance to the remote tracking branch (how many commits to push and to pull).
func (s *WorkspaceService) GitUpstream(ws string) (git.Summary, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return git.Summary{}, err
	}
	return git.Upstream(w.Root)
}

// GitPush pushes committed changes to the remote.
func (s *WorkspaceService) GitPush(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Push(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitBrowseURL is the web address of a file line on origin (the current branch, or the commit with permalink).
func (s *WorkspaceService) GitBrowseURL(ws, path string, line int, permalink bool) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.BrowseURL(w.Root, path, line, permalink)
}

// GitPull pulls changes from the remote.
func (s *WorkspaceService) GitPull(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Pull(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitFetch fetches remote refs.
func (s *WorkspaceService) GitFetch(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Fetch(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitBranches lists the local branches, the most recently committed first.
func (s *WorkspaceService) GitBranches(ws string) ([]string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Branches(w.Root)
}

// GitBranchList lists local and remote-only branches with remote and merged status.
func (s *WorkspaceService) GitBranchList(ws string) ([]git.BranchInfo, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.BranchList(w.Root)
}

// GitCheckout switches to a local branch.
func (s *WorkspaceService) GitCheckout(ws, branch string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Checkout(w.Root, branch); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitCreateBranch creates a branch at HEAD and switches to it.
func (s *WorkspaceService) GitCreateBranch(ws, name string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.CreateBranch(w.Root, name); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitDeleteBranch safely deletes a merged local branch.
func (s *WorkspaceService) GitDeleteBranch(ws, name string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.DeleteBranch(w.Root, name); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitRebase rebases the current branch on its upstream branch.
func (s *WorkspaceService) GitRebase(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Rebase(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// HeadFile is a file's text at HEAD; Tracked is false for new files and outside a repository.
type HeadFile struct {
	Text    string `json:"text"`
	Tracked bool   `json:"tracked"`
}

func (s *WorkspaceService) GitHead(ws, path string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if _, err := w.Resolve(path); err != nil {
		return HeadFile{}, err
	}
	text, tracked, err := git.Head(w.Root, path)
	return HeadFile{Text: text, Tracked: tracked}, err
}

// GitLog is the newest commits for the History section: HEAD and its upstream, or with all every branch.
func (s *WorkspaceService) GitLog(ws string, all bool, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Log(w.Root, all, limit)
}

// GitFileLog is the newest commits that touched path, following renames.
func (s *WorkspaceService) GitFileLog(ws, rel string, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return nil, err
	}
	return git.FileLog(w.Root, rel, limit)
}

// GitLineLog is the newest commits that changed the lines from..to of path.
func (s *WorkspaceService) GitLineLog(ws, rel string, from, to, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return nil, err
	}
	return git.LineLog(w.Root, rel, from, to, limit)
}

// GitCommitURL is the web address of a commit on origin.
func (s *WorkspaceService) GitCommitURL(ws, rev string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.CommitURL(w.Root, rev)
}

// GitStashes lists the stashes, newest first.
func (s *WorkspaceService) GitStashes(ws string) ([]git.StashEntry, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Stashes(w.Root)
}

// GitStashPush puts all changes, new files included, into a new stash.
func (s *WorkspaceService) GitStashPush(ws, msg string) error {
	return s.gitStash(ws, msg, git.StashPush)
}

// GitStashPop brings a stash back and removes it.
func (s *WorkspaceService) GitStashPop(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashPop)
}

// GitStashApply brings a stash back and keeps it.
func (s *WorkspaceService) GitStashApply(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashApply)
}

// GitStashDrop deletes a stash.
func (s *WorkspaceService) GitStashDrop(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashDrop)
}

func (s *WorkspaceService) gitStash(ws, arg string, op func(root, arg string) error) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	// also after an error: a pop with a conflict has changed files
	defer s.emit("git:changed", GitChange{WS: ws})
	return op(w.Root, arg)
}

// GitCommitFiles is the files a commit touched (rev: a hash, optionally with ^ or ~N).
func (s *WorkspaceService) GitCommitFiles(ws, rev string) ([]git.CommitFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Files(w.Root, rev)
}

// resolveGitPath checks rel with w.Resolve, walking up folders that are gone from the working tree or are now files.
func resolveGitPath(w *workspace.Workspace, rel string) error {
	for cur := rel; ; cur = path.Dir(filepath.ToSlash(cur)) {
		_, err := w.Resolve(cur)
		if !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, syscall.ENOTDIR) || cur == "." || cur == "/" {
			return err
		}
	}
}

// GitFileAt is a file's text at a commit; Tracked is false when the file did not exist there.
func (s *WorkspaceService) GitFileAt(ws, rel, rev string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return HeadFile{}, err
	}
	text, ok, err := git.FileAt(w.Root, rel, rev)
	return HeadFile{Text: text, Tracked: ok}, err
}

// GitIndex is a file's text in the index (staged); Tracked is false when it isn't in the index.
func (s *WorkspaceService) GitIndex(ws, path string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, path); err != nil {
		return HeadFile{}, err
	}
	text, tracked, err := git.Index(w.Root, path)
	return HeadFile{Text: text, Tracked: tracked}, err
}

// GitStage is a file's text in merge stage n (1 base, 2 ours, 3 theirs); Tracked is false when that stage is missing.
func (s *WorkspaceService) GitStage(ws, path string, n int) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, path); err != nil {
		return HeadFile{}, err
	}
	text, ok, err := git.Stage(w.Root, path, n)
	return HeadFile{Text: text, Tracked: ok}, err
}

// GitApplyHunk stages one hunk of a file in the index, or with reverse takes it out again (see git.ApplyHunk).
func (s *WorkspaceService) GitApplyHunk(ws, path, hunk string, reverse bool) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	return git.ApplyHunk(w.Root, path, hunk, reverse)
}

// GitBlame is who last changed line (1-based) of a file; text is the buffer's if it has unsaved changes, else "".
// nil: nothing to show (no repository, file not tracked).
func (s *WorkspaceService) GitBlame(ws, path, text string, line int) (*git.Blame, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if _, err := w.Resolve(path); err != nil {
		return nil, err
	}
	b, ok, err := git.LineBlame(w.Root, path, text, line)
	if !ok || err != nil {
		return nil, err
	}
	return &b, nil
}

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

// Find fuzzy-matches workspace paths. The index is built on the first call (K10) and kept;
// ignored=true searches files Git ignores too (Q26). File changes drop it, see changed.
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

package app

import (
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/Mirac61/ayaz/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
)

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

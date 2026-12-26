package app

import (
	"context"
	"runtime"
	"strings"
	"unicode"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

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
		closing := s.closing[win.ID()] || remoteClosing(win.ID())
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

// useFramelessWindow enables a frameless window for local Windows and Linux windows so the app renders its own
// titlebar controls. macOS uses MacTitleBarHidden with native traffic lights, and remote windows keep their native
// frame because remote mode hides the custom controls.
func useFramelessWindow(goos string, remote bool) bool {
	return goos != "darwin" && !remote
}

// NewWindow opens a local window at url with the app's window options; name "" gets Wails' "window-<id>".
func NewWindow(a *application.App, name, url string) *application.WebviewWindow {
	return newWindow(a, name, url, false)
}

func newWindow(a *application.App, name, url string, remote bool) *application.WebviewWindow {
	opts := application.WebviewWindowOptions{
		Name:      name,
		Title:     "Ayaz",
		Width:     1200,
		Height:    800,
		Frameless: useFramelessWindow(runtime.GOOS, remote),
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

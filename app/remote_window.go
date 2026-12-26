package app

import (
	"io"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// RemoteWindowTitle formats the window title as "<host>: <folder>".
func RemoteWindowTitle(host, folder string) string {
	clean := strings.TrimRight(folder, "/")
	name := path.Base(clean)
	if name == "" || name == "." || name == "/" {
		name = folder
	}
	if host == "" {
		return name
	}
	return host + ": " + name
}

// RemoteWindowURL appends remote mode query parameters to the tunnel URL.
func RemoteWindowURL(baseURL, host, folder string) string {
	u, err := url.Parse(baseURL)
	if err != nil {
		return baseURL
	}
	q := u.Query()
	q.Set("remote", "1")
	if host != "" {
		q.Set("host", host)
	}
	if folder != "" {
		q.Set("folder", folder)
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// CloseRemoteSession closes the SSH tunnel session when the remote window closes.
func CloseRemoteSession(sess io.Closer) {
	if sess != nil {
		_ = sess.Close()
	}
}

// closeAgainWithin: a second close this soon goes through, the way out when the page can't answer (dead tunnel).
const closeAgainWithin = 4 * time.Second

// closeGate holds a remote window's close until its page has checked for unsaved text.
type closeGate struct {
	mu      sync.Mutex
	asked   time.Time
	allowed bool
}

// hold reports whether this close has to wait for the page.
func (g *closeGate) hold(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.allowed || now.Sub(g.asked) < closeAgainWithin {
		g.allowed = true
		return false
	}
	g.asked = now
	return true
}

func (g *closeGate) allow() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.allowed = true
}

func (g *closeGate) isAllowed() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.allowed
}

// remoteGates maps a remote window's id to its *closeGate.
var remoteGates sync.Map

// remoteClosing reports that window id is a remote window on its way out.
func remoteClosing(id uint) bool {
	g, ok := remoteGates.Load(id)
	return ok && g.(*closeGate).isAllowed()
}

// The page of a remote window has no bound services here: it asks with this raw message (core/backend.ts).
const closeWindowMessage = "ayaz:close-window"

// RemoteMessage is the app's RawMessageHandler: it closes a remote window that asks for it, nothing else.
func RemoteMessage(win application.Window, message string, _ *application.OriginInfo) {
	if g, ok := remoteGates.Load(win.ID()); ok && message == closeWindowMessage {
		g.(*closeGate).allow()
		win.Close()
	}
}

// RemoteShouldQuit runs on Cmd+Q in `ayaz remote` and `ayaz container`: every window is asked like by its close button.
func RemoteShouldQuit() bool {
	open := 0
	for _, win := range application.Get().Window.GetAll() {
		if !remoteClosing(win.ID()) {
			open++
			win.Close()
		}
	}
	return open == 0
}

// closeRemoteWindow tears down the session for a closing remote window while keeping its gate allowed: on Linux the
// last window's close calls ShouldQuit/RemoteShouldQuit while the window is still listed, and deleting the gate would
// make it count the dying window as open.
func closeRemoteWindow(gate *closeGate, sess io.Closer) {
	gate.allow()
	CloseRemoteSession(sess)
}

// OpenRemoteWindow opens a Wails window pointing at the tunneled remote server
// and ensures closing the window terminates the SSH session.
func OpenRemoteWindow(a *application.App, sess io.Closer, baseURL, host, folder string) *application.WebviewWindow {
	win := NewWindow(a, "", RemoteWindowURL(baseURL, host, folder))
	win.SetTitle(RemoteWindowTitle(host, folder))
	gate := &closeGate{}
	remoteGates.Store(win.ID(), gate)
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if gate.hold(time.Now()) {
			e.Cancel()
			win.ExecJS(`window.dispatchEvent(new Event("ayaz:close-request"))`)
		}
	})
	win.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		closeRemoteWindow(gate, sess)
	})
	return win
}

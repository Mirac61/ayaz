package app

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

type tunnelRetrier interface {
	RetryReconnect()
}

// startRemoteControl starts a loopback-only endpoint that lets the remote window trigger a tunnel rebuild.
func startRemoteControl(allowedOrigin string, onRetry func()) (ctrlURL string, stop func(), err error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", nil, err
	}
	token := hex.EncodeToString(raw[:])
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", nil, err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/retry", func(w http.ResponseWriter, r *http.Request) {
		if allowedOrigin != "" {
			w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
			w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		got := r.URL.Query().Get("token")
		if subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if onRetry != nil {
			onRetry()
		}
		w.WriteHeader(http.StatusOK)
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		_ = srv.Serve(ln)
	}()
	ctrlURL = "http://" + ln.Addr().String() + "/retry?token=" + url.QueryEscape(token)
	return ctrlURL, func() { _ = srv.Close() }, nil
}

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
	winURL := RemoteWindowURL(baseURL, host, folder)
	stopCtrl := func() {}
	if r, ok := sess.(tunnelRetrier); ok {
		allowedOrigin := ""
		if u, err := url.Parse(baseURL); err == nil && u.Scheme != "" && u.Host != "" {
			allowedOrigin = u.Scheme + "://" + u.Host
		}
		if ctrlURL, stop, err := startRemoteControl(allowedOrigin, r.RetryReconnect); err == nil {
			stopCtrl = stop
			if u, err := url.Parse(winURL); err == nil {
				q := u.Query()
				q.Set("ctrl", ctrlURL)
				u.RawQuery = q.Encode()
				winURL = u.String()
			}
		}
	}
	win := newWindow(a, "", winURL, true)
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
		stopCtrl()
		closeRemoteWindow(gate, sess)
	})
	return win
}

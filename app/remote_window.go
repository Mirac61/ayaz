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
	win := NewWindow(a, "", winURL)
	win.SetTitle(RemoteWindowTitle(host, folder))
	win.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		stopCtrl()
		CloseRemoteSession(sess)
	})
	return win
}

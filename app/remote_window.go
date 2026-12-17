package app

import (
	"io"
	"net/url"
	"path"
	"strings"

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

// OpenRemoteWindow opens a Wails window pointing at the tunneled remote server
// and ensures closing the window terminates the SSH session.
func OpenRemoteWindow(a *application.App, sess io.Closer, baseURL, host, folder string) *application.WebviewWindow {
	win := NewWindow(a, "", RemoteWindowURL(baseURL, host, folder))
	win.SetTitle(RemoteWindowTitle(host, folder))
	win.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		CloseRemoteSession(sess)
	})
	return win
}

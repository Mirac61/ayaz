//go:build server

package app

import (
	"bytes"
	"io"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestInitServerAuth(t *testing.T) {
	t.Setenv("WAILS_SERVER_HOST", "0.0.0.0")
	t.Setenv("WAILS_SERVER_PORT", "")
	t.Setenv("AYAZ_SERVER_TOKEN", "")
	oldToken := serverToken
	oldTracker := serverIdleTracker
	serverToken = ""
	t.Cleanup(func() {
		if serverIdleTracker != nil && serverIdleTracker != oldTracker {
			serverIdleTracker.Stop()
		}
		serverIdleTracker = oldTracker
		serverToken = oldToken
	})

	oldStdout := os.Stdout
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = w
	defer func() { os.Stdout = oldStdout }()

	if err := InitServerAuth(); err != nil {
		t.Fatalf("InitServerAuth: %v", err)
	}
	_ = w.Close()
	var buf bytes.Buffer
	_, _ = io.Copy(&buf, r)
	_ = r.Close()

	if got := os.Getenv("WAILS_SERVER_HOST"); got != "127.0.0.1" {
		t.Fatalf("WAILS_SERVER_HOST = %q, want 127.0.0.1", got)
	}
	port := os.Getenv("WAILS_SERVER_PORT")
	if port == "" {
		t.Fatal("WAILS_SERVER_PORT was not set")
	}
	if len(serverToken) != 64 {
		t.Fatalf("serverToken length = %d, want 64", len(serverToken))
	}
	want := "AYAZ_URL=http://127.0.0.1:" + port + "/?token=" + serverToken
	if !strings.Contains(buf.String(), want) {
		t.Fatalf("stdout %q does not contain %q", buf.String(), want)
	}
}

func TestConfigureServerIdleGracefulShutdown(t *testing.T) {
	oldTracker := serverIdleTracker
	var busy atomic.Bool
	busy.Store(true)
	var shutdownCalled atomic.Bool

	serverIdleTracker = NewIdleTracker(30*time.Millisecond, func() {
		t.Error("default exit callback should be replaced")
	})
	t.Cleanup(func() {
		serverIdleTracker.Stop()
		serverIdleTracker = oldTracker
	})

	ConfigureServerIdle(busy.Load, func() {
		shutdownCalled.Store(true)
	})

	time.Sleep(80 * time.Millisecond)
	if shutdownCalled.Load() {
		t.Fatal("shutdown should not run while busy")
	}

	busy.Store(false)
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if shutdownCalled.Load() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected graceful shutdown callback after idle")
}

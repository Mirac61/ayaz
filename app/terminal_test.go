package app

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/Mirac61/ayaz/internal/lsp"
	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/pty"
)

// Quitting hangs up tracked shells: their output ends.
func TestShutdownClosesShells(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh; the ConPTY side is checked on a real Windows machine")
	}
	s := NewWorkspaceService(nil)
	sess, err := pty.Start(t.TempDir(), 80, 24, "/bin/sh")
	if err != nil {
		t.Fatal(err)
	}
	out := sess.Output()
	s.track(sess, "", true)
	s.ServiceShutdown()
	sess.Close() // the stream handler's deferred Close must not hang
	select {
	case <-drain(out):
	case <-time.After(5 * time.Second):
		t.Fatal("shell still running after shutdown")
	}
}

func drain(ch <-chan []byte) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		for range ch {
		}
		close(done)
	}()
	return done
}

// Close(ws) stops that workspace's shells and servers and forgets its ID; another workspace keeps running (ADR-0014).
func TestCloseWorkspace(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh; the ConPTY side is checked on a real Windows machine")
	}
	s := NewWorkspaceService(nil)
	a, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	shell := func(ws string) <-chan []byte {
		sess, err := pty.Start(t.TempDir(), 80, 24, "/bin/sh")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(sess.Close)
		s.track(sess, ws, true)
		return sess.Output()
	}
	outA, outB := shell(a.ID), shell(b.ID)
	srv, err := lsp.Start(t.TempDir(), "/bin/sh", "cat")
	if err != nil {
		t.Fatal(err)
	}
	s.trackServer(srv, a.ID, true)

	s.Close(a.ID)
	select {
	case <-drain(outA):
	case <-time.After(5 * time.Second):
		t.Fatal("shell of the closed workspace still running")
	}
	if _, err := srv.Recv(); err == nil {
		t.Fatal("server of the closed workspace still running")
	}
	if _, err := s.List(a.ID, ""); err == nil {
		t.Fatal("closed workspace ID still works")
	}
	select {
	case <-drain(outB):
		t.Fatal("the other workspace's shell was closed")
	case <-time.After(200 * time.Millisecond):
	}
	if _, err := s.List(b.ID, ""); err != nil {
		t.Fatal(err)
	}
}

func TestStartDir(t *testing.T) {
	root, other := t.TempDir(), t.TempDir()
	for _, c := range []struct{ want, got string }{
		{other, other},
		{"", root},
		{"relative/dir", root},
		{filepath.Join(other, "gone"), root},
	} {
		if got := startDir(root, c.want); got != c.got {
			t.Errorf("startDir(%q) = %q, want %q", c.want, got, c.got)
		}
	}
}

// A server that registers after its workspace closed (the agent was still starting) must be refused, or nothing
// would ever stop it.
func TestTrackServerRefusesClosedWorkspace(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh")
	}
	s := NewWorkspaceService(nil)
	b, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	srv, err := lsp.Start(t.TempDir(), "/bin/sh", "cat")
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	if !s.trackServer(srv, b.ID, true) {
		t.Fatal("open workspace refused")
	}
	s.Close(b.ID)
	if s.trackServer(srv, b.ID, true) {
		t.Error("closed workspace accepted a server")
	}
	s.trackServer(srv, b.ID, false) // what the handler's defer does
	s.trackServer(srv, b.ID, true)
	if len(s.servers) != 0 {
		t.Errorf("%d servers registered for a closed workspace", len(s.servers))
	}
}

// A debug adapter's runInTerminal environment, as the frontend sends it, reaches the program of the terminal and wins
// over what the login shell's profiles set.
func TestTerminalEnv(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh")
	}
	home := t.TempDir()
	profile := "export AYAZ_ADDED=from-profile AYAZ_REMOVED=from-profile\n"
	for _, name := range []string{".profile", ".zshenv", ".zprofile", ".bash_profile"} {
		if err := os.WriteFile(filepath.Join(home, name), []byte(profile), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("HOME", home)
	t.Setenv("ZDOTDIR", home)
	var cfg termConfig
	frame := `{"cols":200,"rows":24,"cmd":"echo \"[$AYAZ_ADDED][${AYAZ_REMOVED-gone}][${AYAZ_RUN-}${AYAZ_ENV_0-}]\"; echo done","env":{"AYAZ_ADDED":"a b'\"$x","AYAZ_REMOVED":null,"UID":"1","bad;name":"1"}}`
	if err := json.Unmarshal([]byte(frame), &cfg); err != nil {
		t.Fatal(err)
	}
	for _, shell := range []string{"/bin/sh", "/bin/bash", "/bin/zsh"} {
		if _, err := os.Stat(shell); err != nil {
			continue
		}
		sess, err := startTerm(home, shell, cfg)
		if err != nil {
			t.Fatal(err)
		}
		var out strings.Builder
		for b := range sess.Output() {
			out.Write(b)
		}
		sess.Close()
		if !strings.Contains(out.String(), `[a b'"$x][gone][]`) || !strings.Contains(out.String(), "done") {
			t.Errorf("%s: output %q", shell, out.String())
		}
	}
	if run, env := proc.AfterProfiles("prog", cfg.Env, false); strings.Contains(run+*env["AYAZ_RUN"], "a b") {
		t.Error("a value got into a command line")
	}
}

func TestWithPath(t *testing.T) {
	home, other := "/home", "/x"
	cases := map[string]struct {
		env map[string]*string
		// "" means PATH is not set or removed
		want string
	}{
		"nil env":               {nil, "/enriched"},
		"other variable":        {map[string]*string{"FOO": &other}, "/enriched"},
		"explicit PATH wins":    {map[string]*string{"PATH": &home}, "/home"},
		"explicit removal wins": {map[string]*string{"PATH": nil}, ""},
	}
	for name, c := range cases {
		before := len(c.env)
		got := withPath(c.env, "/enriched")
		if v, ok := got["PATH"]; (v != nil) != (c.want != "") || (v != nil && *v != c.want) {
			t.Errorf("%s: PATH = %v (%v), want %q", name, v, ok, c.want)
		}
		if len(c.env) != before {
			t.Errorf("%s: the caller's env map was changed", name)
		}
	}
}

func TestExitReport(t *testing.T) {
	if got, want := exitReport(3), "\x1b]777;ayaz-exit;3\x07"; got != want {
		t.Errorf("exitReport(3) = %q, want %q", got, want)
	}
}

func TestPersistentPtyReattachAndReplay(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh")
	}
	s := NewWorkspaceService(nil)
	ws, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cfg := termConfig{Cols: 80, Rows: 24, WS: ws.ID, PtyID: "pty-persist-1", WindowMs: 4, MaxBytes: 16 << 10}
	first, reattached, err := s.getOrStartPty(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if reattached {
		t.Fatal("first attach should start a new shell")
	}
	second, reattached, err := s.getOrStartPty(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if !reattached || second != first {
		t.Fatal("second attach should reuse the existing shell entry")
	}
	// A different workspace must not be able to hijack or overwrite another workspace's ptyId.
	otherWS, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.getOrStartPty(termConfig{Cols: 80, Rows: 24, WS: otherWS.ID, PtyID: "pty-persist-1"}); err == nil {
		t.Fatal("expected error when another workspace reuses an active ptyId")
	}
	first.mu.Lock()
	first.appendReplay([]byte("hello "))
	first.appendReplay([]byte("world"))
	got := string(first.replay)
	first.mu.Unlock()
	if got != "hello world" {
		t.Fatalf("replay = %q, want %q", got, "hello world")
	}
	// Closing the workspace stops the persistent shell and clears the registry entry.
	s.Close(ws.ID)
	s.mu.Lock()
	remaining := len(s.ptySessions)
	s.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected 0 ptySessions after workspace close, got %d", remaining)
	}
}

func TestClosePersistentTerminalCloseOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh")
	}
	t.Setenv("SHELL", "/bin/sh")
	s := NewWorkspaceService(nil)
	ws, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close(ws.ID)
	otherWS, err := s.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close(otherWS.ID)

	// Closing a non-existent session must not spawn one.
	s.closePersistentTerminal("pty-missing", ws.ID)
	s.mu.Lock()
	count := len(s.ptySessions)
	s.mu.Unlock()
	if count != 0 {
		t.Fatalf("expected 0 ptySessions after closing missing id, got %d", count)
	}

	cfg := termConfig{Cols: 80, Rows: 24, WS: ws.ID, PtyID: "pty-close-only-1", WindowMs: 4, MaxBytes: 16 << 10}
	entry, _, err := s.getOrStartPty(cfg)
	if err != nil {
		t.Fatal(err)
	}
	connClosed := false
	entry.mu.Lock()
	entry.closeConn = func() { connClosed = true }
	entry.mu.Unlock()
	// Wrong workspace must not close the session.
	s.closePersistentTerminal("pty-close-only-1", otherWS.ID)
	s.mu.Lock()
	count = len(s.ptySessions)
	s.mu.Unlock()
	if count != 1 {
		t.Fatalf("expected 1 ptySession after wrong-workspace close, got %d", count)
	}
	if connClosed {
		t.Fatal("wrong-workspace close must not close attached connection")
	}
	// Matching workspace closes, disconnects attached client, and removes it.
	s.closePersistentTerminal("pty-close-only-1", ws.ID)
	s.mu.Lock()
	count = len(s.ptySessions)
	s.mu.Unlock()
	if count != 0 {
		t.Fatalf("expected 0 ptySessions after matching closeOnly, got %d", count)
	}
	if !connClosed {
		t.Fatal("expected attached connection to be closed")
	}
}

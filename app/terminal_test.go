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
	if run, env := afterProfiles("prog", cfg.Env, false); strings.Contains(run+*env["AYAZ_RUN"], "a b") {
		t.Error("a value got into a command line")
	}
}

// Windows' PowerShell runs the script itself; there is none here, so the script is checked as text.
func TestAfterProfilesPowerShell(t *testing.T) {
	value, empty := "secret", ""
	run, env := afterProfiles("prog arg", map[string]*string{"A": &value, "B": nil, "bad;name": &value, "e": &empty}, true)
	if run != "Invoke-Expression $env:AYAZ_RUN" {
		t.Errorf("command: %q", run)
	}
	want := "$env:A = $env:AYAZ_ENV_0\nRemove-Item Env:AYAZ_ENV_0\nRemove-Item -ErrorAction SilentlyContinue Env:B\nRemove-Item Env:AYAZ_RUN\nprog arg"
	if got := *env["AYAZ_RUN"]; got != want {
		t.Errorf("script:\n%q\nwant\n%q", got, want)
	}
	if *env["AYAZ_ENV_0"] != value || env["A"] == nil || env["B"] != nil {
		t.Errorf("environment: %v", env)
	}
}

func TestAfterProfilesKeepsItsOwnNamesApart(t *testing.T) {
	first, second, third := "first", "second", "third"
	_, env := afterProfiles("prog", map[string]*string{"AYAZ_ENV_1": &first, "B": &second, "AYAZ_RUN": &third}, false)
	if *env["AYAZ_ENV_1"] != first || *env["AYAZ_RUN"] != third {
		t.Errorf("a configured variable was overwritten: %q %q", *env["AYAZ_ENV_1"], *env["AYAZ_RUN"])
	}
	if script := env["AYAZ_X_RUN"]; script == nil || strings.Contains(*script, "unset AYAZ_RUN\n") {
		t.Errorf("transport script: %v", env)
	}
}

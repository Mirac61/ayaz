//go:build !windows

package preview

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// fakeNode is a shell script in node's place: it gets the script as $1 and the project root as $2.
func fakeNode(t *testing.T, body string) *Servers {
	t.Helper()
	node := filepath.Join(t.TempDir(), "node")
	if err := os.WriteFile(node, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
	return &Servers{Node: func() (string, error) { return node, nil }}
}

const serving = `echo start >> "$2/launches"
sleep 60 &
echo $! > "$2/child.pid"
echo "READY http://127.0.0.1:1/__ayaz_preview"
cat >/dev/null
`

func open(t *testing.T, s *Servers, root, dir string) *Server {
	t.Helper()
	srv, _, err := s.Open("ws", root, dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(srv.Close)
	return srv
}

func launches(t *testing.T, root string) int {
	t.Helper()
	b, _ := os.ReadFile(filepath.Join(root, "launches"))
	return strings.Count(string(b), "start")
}

func TestReusesAndRestartsAfterACrash(t *testing.T) {
	s, root, dir := fakeNode(t, serving), t.TempDir(), t.TempDir()
	first := open(t, s, root, dir)
	url, err := first.Wait()
	if err != nil || url != "http://127.0.0.1:1/__ayaz_preview" {
		t.Fatalf("url %q, err %v", url, err)
	}
	if _, started, _ := s.Open("ws", root, dir); started || launches(t, root) != 1 {
		t.Fatalf("second open started another server")
	}
	if err := first.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	<-first.Done()
	second := open(t, s, root, dir)
	if _, err := second.Wait(); err != nil || second == first || launches(t, root) != 2 {
		t.Fatalf("no new server after a crash: %v", err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "preview.mjs")); err != nil || string(b) != string(script) {
		t.Fatalf("script not written: %v", err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "styles.mjs")); err != nil || string(b) != string(styles) {
		t.Fatalf("styles module not written: %v", err)
	}
}

func TestCloseEndsTheProcessGroup(t *testing.T) {
	s, root := fakeNode(t, serving), t.TempDir()
	srv := open(t, s, root, t.TempDir())
	if _, err := srv.Wait(); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(root, "child.pid"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
	<-srv.Done()
	// the orphaned grandchild is reaped by init, which may take a moment
	for deadline := time.Now().Add(5 * time.Second); alive(pid); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("grandchild %d still runs", pid)
		}
	}
}

func TestStartErrorsShowTheOutput(t *testing.T) {
	for name, body := range map[string]string{
		"it exited":           "echo boom >&2; exit 1\n",
		"no answer within 2s": "echo boom; cat >/dev/null\n",
	} {
		s := fakeNode(t, body)
		s.Timeout = 2 * time.Second // long enough for the fake to print first, also on a loaded runner
		if name == "it exited" {
			s.Timeout = time.Minute
		}
		srv := open(t, s, t.TempDir(), t.TempDir())
		_, err := srv.Wait()
		if err == nil || !strings.Contains(err.Error(), name) || !strings.Contains(err.Error(), "boom") {
			t.Errorf("%s: got %v", name, err)
		}
		select {
		case <-srv.Done():
		case <-time.After(10 * time.Second):
			t.Errorf("%s: still running", name)
		}
	}
}

func TestNoNode(t *testing.T) {
	s := &Servers{Node: func() (string, error) { return "", os.ErrNotExist }}
	if _, _, err := s.Open("ws", t.TempDir(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "cannot find Node.js") {
		t.Fatalf("got %v", err)
	}
}

func TestRoot(t *testing.T) {
	base := t.TempDir()
	ws := filepath.Join(base, "ws")
	file := filepath.Join(ws, "app", "src", "Button.tsx")
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	// above the workspace: must not count
	if err := os.WriteFile(filepath.Join(base, "vite.config.ts"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got, err := Root(ws, file); err == nil {
		t.Fatalf("found a root above the workspace: %s", got)
	}
	for _, dir := range []string{ws, filepath.Join(ws, "app")} {
		if err := os.WriteFile(filepath.Join(dir, "vite.config.js"), nil, 0o644); err != nil {
			t.Fatal(err)
		}
		if got, err := Root(ws, file); err != nil || got != dir {
			t.Fatalf("got %q %v, want %q", got, err, dir)
		}
	}
}

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

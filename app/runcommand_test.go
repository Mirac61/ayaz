//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestRunCommand(t *testing.T) {
	t.Setenv("SHELL", "/bin/sh")
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := NewWorkspaceService(nil)
	w, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	run := func(command string) RunResult {
		t.Helper()
		res, err := s.RunCommand(w.ID, command)
		if err != nil {
			t.Fatalf("%q: %v", command, err)
		}
		return res
	}

	if res := run("echo hello"); res.Code != 0 || res.TimedOut || !strings.Contains(res.Output, "hello") {
		t.Errorf("exit 0: %+v", res)
	}
	if res := run("echo out; echo err >&2; exit 3"); res.Code != 3 || !strings.Contains(res.Output, "out\n") || !strings.Contains(res.Output, "err\n") {
		t.Errorf("exit 3 with both streams: %+v", res)
	}
	if res := run("pwd"); !strings.Contains(res.Output, root) {
		t.Errorf("not run in the root %s: %q", root, res.Output)
	}
	res := run("head -c 2097152 /dev/zero | tr '\\0' x")
	if !strings.HasSuffix(res.Output, "\n… output truncated") || len(res.Output) > runOutputLimit+64 {
		t.Errorf("2 MB: %d bytes, code %d", len(res.Output), res.Code)
	}
	if res := run("sleep 3 & echo started"); res.Code != 0 || !strings.Contains(res.Output, "started") {
		t.Errorf("a background child: %+v", res)
	}

	defer func(d time.Duration) { runTimeout = d }(runTimeout)
	runTimeout = 300 * time.Millisecond
	start := time.Now()
	if res := run("sleep 30"); !res.TimedOut || time.Since(start) > 10*time.Second {
		t.Errorf("timeout: %+v after %v", res, time.Since(start))
	}

	runTimeout = time.Minute
	ended := make(chan bool, 1)
	other, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		res, err := s.RunCommand(other.ID, "touch started; sleep 30")
		// Close may also win before the command is tracked, which is an error
		ended <- err != nil || res.Code != 0
	}()
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(root, "started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the command did not start")
		}
	}
	// the file is there a moment before or after the command is tracked; Close must end it either way
	time.Sleep(100 * time.Millisecond)
	s.Close(other.ID)
	select {
	case stopped := <-ended:
		if !stopped {
			t.Error("a command of a closed folder ran to a clean end")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("closing the folder left the command running")
	}

	// a child left in the background ends with its folder
	third, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	res, err = s.RunCommand(third.ID, "sleep 30 >/dev/null 2>&1 & echo $!")
	if err != nil {
		t.Fatal(err)
	}
	fields := strings.Fields(res.Output)
	pid, err := strconv.Atoi(fields[len(fields)-1])
	if err != nil || syscall.Kill(pid, 0) != nil {
		t.Fatalf("no running child: %q, %v", res.Output, err)
	}
	defer func() { _ = syscall.Kill(pid, syscall.SIGKILL) }()
	s.Close(third.ID)
	for deadline := time.Now().Add(5 * time.Second); syscall.Kill(pid, 0) == nil; time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("a background child outlived its folder")
		}
	}

	if _, err := s.RunCommand("nope", "true"); err == nil {
		t.Error("an unknown workspace must fail")
	}
	t.Setenv("SHELL", "/nonexistent/shell")
	if _, err := s.RunCommand(w.ID, "true"); err == nil {
		t.Error("a shell that cannot start must fail")
	}
}

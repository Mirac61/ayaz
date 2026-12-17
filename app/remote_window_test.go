package app

import (
	"os/exec"
	"strings"
	"testing"
)

type fakeCloser struct {
	closed bool
}

func (f *fakeCloser) Close() error {
	f.closed = true
	return nil
}

func TestRemoteWindowTitle(t *testing.T) {
	if got := RemoteWindowTitle("vm", "/home/user/projekt"); got != "vm: projekt" {
		t.Fatalf("got %q, want %q", got, "vm: projekt")
	}
	if got := RemoteWindowTitle("prod", "/"); got != "prod: /" {
		t.Fatalf("got %q, want %q", got, "prod: /")
	}
}

func TestRemoteWindowURL(t *testing.T) {
	got := RemoteWindowURL("http://127.0.0.1:4321", "vm", "/home/user/projekt")
	if !strings.Contains(got, "remote=1") || !strings.Contains(got, "host=vm") {
		t.Fatalf("unexpected remote URL: %q", got)
	}
}

func TestCloseRemoteSessionStopsFakeProcess(t *testing.T) {
	fc := &fakeCloser{}
	CloseRemoteSession(fc)
	if !fc.closed {
		t.Fatal("expected CloseRemoteSession to close the session")
	}

	// Also verify with a real short-lived fake process wrapped in a closer.
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatalf("start sleep: %v", err)
	}
	procCloser := &cmdCloser{cmd: cmd}
	CloseRemoteSession(procCloser)
	if !procCloser.waited {
		t.Fatal("expected fake process to be killed and waited on")
	}
}

type cmdCloser struct {
	cmd    *exec.Cmd
	waited bool
}

func (c *cmdCloser) Close() error {
	if c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
		_ = c.cmd.Wait()
		c.waited = true
	}
	return nil
}

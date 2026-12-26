package app

import (
	"os/exec"
	"strings"
	"testing"
	"time"
)

type fakeCloser struct {
	closed bool
}

func (f *fakeCloser) Close() error {
	f.closed = true
	return nil
}

func TestCloseGate(t *testing.T) {
	now := time.Now()
	g := &closeGate{}
	if !g.hold(now) {
		t.Fatal("first close has to ask the page")
	}
	if !g.hold(now.Add(closeAgainWithin)) {
		t.Fatal("a late second close asks again")
	}
	if g.hold(now.Add(closeAgainWithin+time.Second)) || !g.isAllowed() {
		t.Fatal("a quick second close goes through")
	}
	g = &closeGate{}
	g.allow()
	if g.hold(now) {
		t.Fatal("the page allowed it")
	}
}

func TestCloseRemoteWindowKeepsClosingState(t *testing.T) {
	const id uint = 424242
	gate := &closeGate{}
	remoteGates.Store(id, gate)
	t.Cleanup(func() { remoteGates.Delete(id) })

	if remoteClosing(id) {
		t.Fatal("gate should not be closing before closeRemoteWindow")
	}
	fc := &fakeCloser{}
	closeRemoteWindow(gate, fc)
	if !fc.closed {
		t.Fatal("expected closeRemoteWindow to close the session")
	}
	if !remoteClosing(id) {
		t.Fatal("expected remoteClosing to stay true after closeRemoteWindow")
	}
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

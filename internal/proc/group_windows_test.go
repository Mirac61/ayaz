package proc

import (
	"os/exec"
	"testing"
	"time"
)

func TestGroupOutlivesShell(t *testing.T) {
	// the sleep lets NewGroup assign the shell before it starts the child
	cmd := exec.Command(Shell(), ShellArgs("Start-Sleep 2; Start-Process -WindowStyle Hidden ping -ArgumentList '-n','60','127.0.0.1'")...)
	SetHideWindow(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	g := NewGroup(cmd)
	defer g.Release()
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	if !g.Alive() {
		t.Fatal("the background process is not tracked")
	}
	if err := g.Kill(); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(10 * time.Second); g.Alive(); time.Sleep(50 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the background process survived Kill")
		}
	}
}

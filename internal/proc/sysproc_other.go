//go:build !windows

package proc

import (
	"os/exec"
	"syscall"
)

// SetHideWindow is a no-op on non-Windows platforms.
func SetHideWindow(cmd *exec.Cmd) {}

// SetGroup starts cmd in its own process group, so Terminate and Kill reach what it starts.
func SetGroup(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

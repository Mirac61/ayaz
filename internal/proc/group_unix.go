//go:build !windows

package proc

import (
	"os/exec"
	"syscall"
)

// GroupAlive reports whether any process of cmd's own group still runs.
func GroupAlive(cmd *exec.Cmd) bool { return syscall.Kill(-cmd.Process.Pid, 0) == nil }

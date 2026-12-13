//go:build !windows

package dap

import (
	"os/exec"
	"syscall"
)

// serverCommand starts a debug server in its own process group, so Close reaches the programs it started too.
func serverCommand(bin string, args []string) *exec.Cmd {
	cmd := exec.Command(bin, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return cmd
}

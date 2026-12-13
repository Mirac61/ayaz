//go:build !windows

package dap

import (
	"os/exec"
	"syscall"

	"github.com/Mirac61/ayaz/internal/proc"
)

// serverCommand starts a debug server in its own process group, so Close reaches the programs it started too.
func serverCommand(bin string, args []string) *exec.Cmd {
	if p, err := proc.LookPath(bin); err == nil {
		bin = p
	}
	cmd := exec.Command(bin, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return cmd
}

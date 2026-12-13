//go:build windows

package dap

import (
	"os/exec"

	"github.com/Mirac61/ayaz/internal/proc"
)

// serverCommand starts a debug server without a console window; proc.Terminate ends its process tree with taskkill.
func serverCommand(bin string, args []string) *exec.Cmd {
	cmd := exec.Command(bin, args...)
	proc.SetHideWindow(cmd)
	return cmd
}

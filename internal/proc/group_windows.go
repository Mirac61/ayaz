package proc

import "os/exec"

// GroupAlive is always false on Windows.
// shortcut: taskkill cannot find the children of a parent that has exited; a job object would
func GroupAlive(*exec.Cmd) bool { return false }

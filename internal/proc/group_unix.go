//go:build !windows

package proc

import (
	"os/exec"
	"syscall"
)

// Group is a started command with every process it started: its own process group.
type Group struct{ cmd *exec.Cmd }

// NewGroup tracks cmd, which must have been started.
func NewGroup(cmd *exec.Cmd) *Group { return &Group{cmd} }

// Alive reports whether any process of the group still runs.
func (g *Group) Alive() bool { return syscall.Kill(-g.cmd.Process.Pid, 0) == nil }

// Kill ends the whole group.
func (g *Group) Kill() error { return Kill(g.cmd) }

// Release frees what NewGroup holds, once the group is no longer needed.
func (g *Group) Release() {}

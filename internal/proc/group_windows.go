package proc

import (
	"os/exec"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// endSurvivors does nothing on Windows: taskkill cannot find the children of a parent that has exited.
func endSurvivors(*exec.Cmd, time.Duration) {}

// Group is a started command with every process it started, held in a job object: taskkill cannot find the children
// of a parent that has exited.
type Group struct {
	cmd      *exec.Cmd
	mu       sync.Mutex
	job      windows.Handle
	released bool
}

// NewGroup tracks cmd, which must have been started. Without a job object it can only end the tree while cmd runs.
// shortcut: a child started before the assignment escapes; Go cannot start a process suspended
func NewGroup(cmd *exec.Cmd) *Group {
	g := &Group{cmd: cmd}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return g
	}
	p, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err == nil {
		err = windows.AssignProcessToJobObject(job, p)
		_ = windows.CloseHandle(p)
	}
	if err != nil {
		_ = windows.CloseHandle(job)
		return g
	}
	g.job = job
	return g
}

// JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, which x/sys does not declare.
type jobAccounting struct {
	userTime, kernelTime, periodUserTime, periodKernelTime int64
	pageFaults, processes, active, terminated              uint32
}

// Alive reports whether any process of the group still runs.
func (g *Group) Alive() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job == 0 {
		return false
	}
	var info jobAccounting
	err := windows.QueryInformationJobObject(g.job, windows.JobObjectBasicAccountingInformation,
		uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	return err == nil && info.active > 0
}

// Kill ends the whole group.
func (g *Group) Kill() error {
	g.mu.Lock()
	defer g.mu.Unlock()
	switch {
	case g.released:
		return nil
	case g.job == 0:
		return Kill(g.cmd)
	}
	// a child the shell started before the assignment is not in the job; taskkill finds it while the shell runs
	_ = Kill(g.cmd)
	return windows.TerminateJobObject(g.job, 1)
}

// Release frees the job object, once the group is no longer needed.
func (g *Group) Release() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job != 0 {
		_ = windows.CloseHandle(g.job)
	}
	g.job, g.released = 0, true
}

package app

import (
	"bytes"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

// RunResult is how a command ended: its exit code and what it printed.
type RunResult struct {
	Code     int    `json:"code"`
	Output   string `json:"output"`
	TimedOut bool   `json:"timedOut"`
}

const runOutputLimit = 1 << 20

// runTimeout is a variable so a test does not wait 10 minutes.
var runTimeout = 10 * time.Minute

// capped keeps the first runOutputLimit bytes and takes the rest without keeping it, so the program never blocks.
type capped struct {
	buf bytes.Buffer
	cut bool
}

func (c *capped) Write(p []byte) (int, error) {
	n := len(p)
	if room := runOutputLimit - c.buf.Len(); n > room {
		p, c.cut = p[:room], true
	}
	c.buf.Write(p)
	return n, nil
}

// running is a command of RunCommand as Close and a quit see it: the whole process group goes with its workspace.
type running struct{ group *proc.Group }

func (r *running) Close() { _ = r.group.Kill() }

// runShell builds the command in the shell the terminal tasks use: expandTask quotes with '…', which Windows'
// cmd.exe (proc.ShellCommand there) does not know, so a file name could start another program.
func runShell(command string) *exec.Cmd {
	if runtime.GOOS != "windows" {
		return proc.ShellCommand(proc.Shell(), command)
	}
	cmd := exec.Command(proc.Shell(), proc.ShellArgs(command)...)
	proc.SetHideWindow(cmd)
	return cmd
}

// RunCommand runs command through the login shell in the workspace root and waits for its exit code (launch.json's
// preLaunchTask). The error is only for a command that could not be run; a non-zero exit is a result.
// shortcut: no cancel, only the 10 min limit; upgrade with a CancelRunCommand when builds get long
func (s *WorkspaceService) RunCommand(ws, command string) (RunResult, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return RunResult{}, err
	}
	cmd := runShell(command)
	cmd.Dir = w.Root
	out := &capped{}
	// one writer for both, so exec writes from a single goroutine
	cmd.Stdout, cmd.Stderr = out, out
	// a background child that keeps the pipes open must not keep us waiting once the shell has ended
	cmd.WaitDelay = time.Second
	if err := cmd.Start(); err != nil {
		return RunResult{}, err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	run := &running{proc.NewGroup(cmd)}
	if !s.trackServer(run, ws, true) {
		// the folder closed while the command started
		run.Close()
		err := <-done
		run.group.Release()
		return RunResult{}, fmt.Errorf("the folder was closed: %v", err)
	}
	defer func() {
		// the entry must not keep the output
		cmd.Stdout, cmd.Stderr = nil, nil
		untrack := func() {
			s.trackServer(run, ws, false)
			run.group.Release()
		}
		if !run.group.Alive() {
			untrack()
			return
		}
		// children left in the background ("server &") stay tracked until they end, so closing the folder ends them
		go func() {
			for run.group.Alive() {
				time.Sleep(time.Second)
			}
			untrack()
		}()
	}()
	res := RunResult{}
	select {
	case err = <-done:
	case <-time.After(runTimeout):
		res.TimedOut = true
		run.Close()
		err = <-done
	}
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) && !errors.Is(err, exec.ErrWaitDelay) {
		return RunResult{}, err
	}
	res.Code = cmd.ProcessState.ExitCode()
	res.Output = out.buf.String()
	if out.cut {
		res.Output += "\n… output truncated"
	}
	return res, nil
}

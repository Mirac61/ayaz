//go:build !windows

package pty

import (
	"bytes"
	"os"
	"os/exec"
	"sync"
	"syscall"

	"github.com/creack/pty"
)

// Session is one shell on a pseudo terminal.
type Session struct {
	cmd   *exec.Cmd
	tty   *os.File
	done  chan struct{} // closed by Close: unblocks a reader whose channel nobody drains
	close sync.Once
	wait  sync.Once // cmd.Wait runs once, for ExitCode or Close, whichever comes first
}

// Start runs shell (with args) in dir on a new PTY of the given size.
func Start(dir string, cols, rows uint16, shell string, args ...string) (*Session, error) {
	return StartEnv(dir, cols, rows, nil, shell, args...)
}

// StartEnv is Start with changes to the environment: a value sets the variable, nil removes it.
func StartEnv(dir string, cols, rows uint16, env map[string]*string, shell string, args ...string) (*Session, error) {
	cmd := exec.Command(shell, args...)
	cmd.Dir = dir
	cmd.Env = merged(append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor"), env, false)
	tty, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		return nil, err
	}
	return &Session{cmd: cmd, tty: tty, done: make(chan struct{})}, nil
}

// Output streams PTY reads until the shell exits; the channel is closed then.
func (s *Session) Output() <-chan []byte {
	ch := make(chan []byte, 64)
	go func() {
		defer close(ch)
		buf := make([]byte, 32<<10)
		for {
			n, err := s.tty.Read(buf)
			if n > 0 {
				select {
				case ch <- bytes.Clone(buf[:n]):
				case <-s.done: // nobody reads any more (the stream closed): do not block here forever
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	return ch
}

func (s *Session) Write(b []byte) (int, error) { return s.tty.Write(b) }

func (s *Session) Resize(cols, rows uint16) error {
	return pty.Setsize(s.tty, &pty.Winsize{Cols: cols, Rows: rows})
}

// Close hangs up the whole process group (the shell and everything it started) and waits for the shell.
// Safe to call more than once and concurrently (stream end and app shutdown).
func (s *Session) Close() {
	s.close.Do(func() {
		close(s.done)
		// pty.Start runs the shell with Setsid, so its pid is the process group id.
		syscall.Kill(-s.cmd.Process.Pid, syscall.SIGHUP)
		s.tty.Close()
		s.reap()
	})
}

func (s *Session) reap() { s.wait.Do(func() { s.cmd.Wait() }) }

// ExitCode waits for the shell and returns its exit code, -1 if a signal ended it.
func (s *Session) ExitCode() int {
	s.reap()
	return s.cmd.ProcessState.ExitCode()
}

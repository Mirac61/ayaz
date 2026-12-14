package pty

import (
	"bytes"
	"context"
	"os"
	"sync"
	"syscall"

	"github.com/UserExistsError/conpty"
)

// Session is one shell on a Windows pseudo console (ConPTY).
type Session struct {
	cpty  *conpty.ConPty
	done  chan struct{} // closed by Close: unblocks a reader whose channel nobody drains
	close sync.Once
}

// Start runs shell (with args) in dir on a new pseudo console of the given size.
func Start(dir string, cols, rows uint16, shell string, args ...string) (*Session, error) {
	return StartEnv(dir, cols, rows, nil, shell, args...)
}

// StartEnv is Start with changes to the environment: a value sets the variable, nil removes it.
func StartEnv(dir string, cols, rows uint16, env map[string]*string, shell string, args ...string) (*Session, error) {
	line := syscall.EscapeArg(shell)
	for _, a := range args {
		line += " " + syscall.EscapeArg(a)
	}
	opts := []conpty.ConPtyOption{conpty.ConPtyDimensions(int(cols), int(rows)), conpty.ConPtyWorkDir(dir)}
	if len(env) > 0 {
		opts = append(opts, conpty.ConPtyEnv(merged(os.Environ(), env, true)))
	}
	c, err := conpty.Start(line, opts...)
	if err != nil {
		return nil, err
	}
	return &Session{cpty: c, done: make(chan struct{})}, nil
}

// Output streams reads until the shell exits; the channel is closed then.
func (s *Session) Output() <-chan []byte {
	ch := make(chan []byte, 64)
	go func() {
		defer close(ch)
		draining := false
		buf := make([]byte, 32<<10)
		for {
			n, err := s.cpty.Read(buf)
			if n > 0 && !draining {
				select {
				case ch <- bytes.Clone(buf[:n]):
				case <-s.done: // nobody reads any more: stop forwarding, keep draining the ConPTY pipe for Close
					draining = true
				}
			}
			if err != nil {
				return
			}
		}
	}()
	return ch
}

func (s *Session) Write(b []byte) (int, error) { return s.cpty.Write(b) }

func (s *Session) Resize(cols, rows uint16) error { return s.cpty.Resize(int(cols), int(rows)) }

// Close ends the pseudo console, which ends the shell with it. Safe to call more than once and concurrently.
func (s *Session) Close() {
	s.close.Do(func() {
		close(s.done)
		s.cpty.Close()
		s.cpty.Wait(context.Background())
	})
}

// ExitCode waits for the shell and returns its exit code, -1 if that could not be read.
func (s *Session) ExitCode() int {
	code, err := s.cpty.Wait(context.Background())
	if err != nil {
		return -1
	}
	return int(code)
}

package dap

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

// serverReadyTimeout is how long a debug server gets to say it listens, unless ServerReady.Timeout says otherwise.
const serverReadyTimeout = 10 * time.Second

// ServerReady says how a debug server (OpenOCD, J-Link, pyOCD, QEMU) tells that it is up: either an output line
// matching Pattern, or a port on 127.0.0.1 that accepts a connection. One of the two is enough; both empty is an error.
type ServerReady struct {
	Pattern string
	Port    int
	Timeout time.Duration
}

// Server is one running debug server. Close ends its process group and waits.
type Server struct {
	cmd   *exec.Cmd
	close sync.Once
}

// StartServer runs bin with args in dir, without a shell, and waits until it is ready. Every line it writes on stdout
// or stderr goes to onOut as ("console", line+"\n"). On a timeout or an early end the process group is killed and the
// last output line is part of the error.
func StartServer(root, bin string, args []string, ready ServerReady, onOut func(category, text string)) (*Server, error) {
	if ready.Pattern == "" && ready.Port == 0 {
		return nil, errors.New("dap: server ready needs a pattern or a port")
	}
	timeout := ready.Timeout
	if timeout <= 0 {
		timeout = serverReadyTimeout
	}
	var pattern *regexp.Regexp
	if ready.Pattern != "" {
		re, err := regexp.Compile(ready.Pattern)
		if err != nil {
			return nil, fmt.Errorf("dap: server pattern: %w", err)
		}
		pattern = re
	}

	cmd := serverCommand(bin, args)
	cmd.Dir = root
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}

	readyCh := make(chan struct{}, 1)
	done := make(chan struct{})
	var lastMu sync.Mutex
	last := ""
	var readers sync.WaitGroup
	readers.Add(2)
	scan := func(r io.Reader) {
		defer readers.Done()
		scanner := bufio.NewScanner(r)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.TrimSpace(line) != "" {
				lastMu.Lock()
				last = line
				lastMu.Unlock()
			}
			if onOut != nil {
				onOut("console", line+"\n")
			}
			if pattern != nil && pattern.MatchString(line) {
				select {
				case readyCh <- struct{}{}:
				default:
				}
			}
		}
	}
	go scan(stdout)
	go scan(stderr)
	go func() {
		readers.Wait()
		close(done)
	}()
	if ready.Port != 0 {
		go pollPort(ready.Port, done, readyCh)
	}

	lastLine := func() string {
		lastMu.Lock()
		defer lastMu.Unlock()
		return last
	}
	select {
	case <-readyCh:
		return &Server{cmd: cmd}, nil
	case <-done:
		proc.End(cmd, closeGrace)
		return nil, fmt.Errorf("dap: the server ended before it was ready: %s", lastLine())
	case <-time.After(timeout):
		proc.End(cmd, closeGrace)
		return nil, fmt.Errorf("dap: server not ready: %s", lastLine())
	}
}

// pollPort signals ready once 127.0.0.1:port accepts a connection, or stops when the server ends.
func pollPort(port int, done <-chan struct{}, ready chan<- struct{}) {
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		if conn, err := net.DialTimeout("tcp", addr, 200*time.Millisecond); err == nil {
			conn.Close()
			select {
			case ready <- struct{}{}:
			default:
			}
			return
		}
		select {
		case <-done:
			return
		case <-ticker.C:
		}
	}
}

// Close ends the server's process group (the programs it started go with it) and waits. Safe to call more than once.
func (s *Server) Close() {
	s.close.Do(func() {
		proc.End(s.cmd, closeGrace)
	})
}

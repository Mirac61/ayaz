package dap

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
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
	cmd *exec.Cmd
	// closed once the server is reaped and its group ended
	exited <-chan struct{}
	close  sync.Once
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

	// A port that answers already belongs to another program, often a server left from an earlier session.
	if ready.Port != 0 {
		if conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", ready.Port), 200*time.Millisecond); err == nil {
			_ = conn.Close()
			return nil, fmt.Errorf("dap: port %d is already in use", ready.Port)
		}
	}

	cmd := serverCommand(bin, args)
	cmd.Dir = root
	// Own pipes, so Wait does not depend on the readers and can run from the start. There are two, so a half line on
	// one stream is not glued to the next line of the other.
	outR, outW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	errR, errW, err := os.Pipe()
	if err != nil {
		_ = outR.Close()
		_ = outW.Close()
		return nil, err
	}
	cmd.Stdout = outW
	cmd.Stderr = errW
	err = cmd.Start()
	// the server holds its own copies
	_ = outW.Close()
	_ = errW.Close()
	if err != nil {
		_ = outR.Close()
		_ = errR.Close()
		return nil, err
	}

	exited := make(chan struct{})
	grace := closeGrace
	go func() {
		_ = proc.Reap(cmd, grace)
		close(exited)
	}()

	readyCh := make(chan struct{}, 1)
	// two locks: a slow onOut must not hold up lastLine, and with it the timeout
	var lastMu, outMu sync.Mutex
	last := ""
	var readers sync.WaitGroup
	read := func(out *os.File) {
		defer readers.Done()
		defer out.Close()
		// shortcut: a line over 64 KiB arrives in pieces, a pattern across two pieces is missed
		r := bufio.NewReaderSize(out, 64*1024)
		for {
			chunk, err := r.ReadSlice('\n')
			if len(chunk) > 0 {
				line := strings.TrimRight(string(chunk), "\r\n")
				if strings.TrimSpace(line) != "" {
					lastMu.Lock()
					last = line
					lastMu.Unlock()
				}
				if onOut != nil {
					outMu.Lock()
					onOut("console", line+"\n")
					outMu.Unlock()
				}
				if pattern != nil && pattern.MatchString(line) {
					select {
					case readyCh <- struct{}{}:
					default:
					}
				}
			}
			if err != nil && !errors.Is(err, bufio.ErrBufferFull) {
				if !errors.Is(err, io.EOF) {
					log.Println("dap: server output:", err)
				}
				return
			}
		}
	}
	readers.Add(2)
	go read(outR)
	go read(errR)
	// closed at the end of the output
	done := make(chan struct{})
	go func() {
		readers.Wait()
		close(done)
	}()
	stopPoll := make(chan struct{})
	defer close(stopPoll)
	if ready.Port != 0 {
		go pollPort(ready.Port, stopPoll, readyCh)
	}

	lastLine := func() string {
		lastMu.Lock()
		defer lastMu.Unlock()
		return last
	}
	select {
	case <-readyCh:
		return &Server{cmd: cmd, exited: exited}, nil
	case <-exited:
		// the last lines may still be in the pipes; a program that left the group can hold them open
		select {
		case <-done:
		case <-time.After(grace):
		}
		select {
		// the ready line was the last output
		case <-readyCh:
			return &Server{cmd: cmd, exited: exited}, nil
		default:
		}
		return nil, fmt.Errorf("dap: the server ended before it was ready: %s", lastLine())
	case <-time.After(timeout):
		proc.EndWaited(cmd, exited, closeGrace)
		return nil, fmt.Errorf("dap: server not ready: %s", lastLine())
	}
}

// pollPort signals ready once 127.0.0.1:port accepts a connection, or stops when stop closes.
func pollPort(port int, stop <-chan struct{}, ready chan<- struct{}) {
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
		case <-stop:
			return
		case <-ticker.C:
		}
	}
}

// Close ends the server's process group (the programs it started go with it) and waits. Safe to call more than once.
func (s *Server) Close() {
	s.close.Do(func() {
		proc.EndWaited(s.cmd, s.exited, closeGrace)
	})
}

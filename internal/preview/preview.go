// Package preview runs preview.mjs: a project's own Vite serving one component of it.
package preview

import (
	_ "embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

//go:embed preview.mjs
var script []byte

//go:embed styles.mjs
var styles []byte

const (
	grace    = 3 * time.Second
	tailSize = 2 << 10
)

var configs = []string{"vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.mts", "vite.config.cjs", "vite.config.cts"}

// Root is the nearest folder from file upwards that has a Vite config, never above workspace.
// Both are real paths, file inside workspace.
func Root(workspace, file string) (string, error) {
	for dir := filepath.Dir(file); ; dir = filepath.Dir(dir) {
		for _, name := range configs {
			if st, err := os.Stat(filepath.Join(dir, name)); err == nil && st.Mode().IsRegular() {
				return dir, nil
			}
		}
		if dir == workspace || dir == filepath.Dir(dir) {
			return "", errors.New("no vite.config found: Live Preview needs a Vite project")
		}
	}
}

// Server is one running preview server, or one that is still starting.
type Server struct {
	cmd   *exec.Cmd
	done  chan struct{} // closed once the process is reaped
	ready chan struct{} // closed once url or err is set
	url   string
	err   error
	close sync.Once
}

// Wait returns the URL of the preview page once the server is ready.
func (s *Server) Wait() (string, error) {
	<-s.ready
	return s.url, s.err
}

// Done is closed when the server has exited.
func (s *Server) Done() <-chan struct{} { return s.done }

// Close ends the server's process group and waits. Safe to call more than once.
func (s *Server) Close() {
	// stdin stays open until Wait: a script that exits first would leave its children behind on Windows
	s.close.Do(func() {
		proc.EndWaited(s.cmd, s.done, grace)
	})
}

func (s *Server) exited() bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

var readyLine = regexp.MustCompile(`(?m)^READY (\S+)\r?\n`)

// tail keeps the end of the server's output for error messages and reports the READY line.
type tail struct {
	mu    sync.Mutex
	b     []byte
	found chan string // buffered; gets the URL once
	sent  bool
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if !t.sent {
		if m := readyLine.FindSubmatch(t.b); m != nil {
			t.sent = true
			t.found <- string(m[1])
		}
	}
	if len(t.b) > tailSize {
		t.b = t.b[len(t.b)-tailSize:]
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.b))
}

type key struct{ ws, root string }

// Servers holds one server per workspace and project root. The zero value is ready to use.
type Servers struct {
	Node    func() (string, error) // finds node; nil means the developer PATH
	Timeout time.Duration          // for READY; 0 means 20 seconds

	mu sync.Mutex
	m  map[key]*Server
}

// Open returns the running server of root, or starts one in dir (where the script is written to).
// started is true for a new server: the caller then owns closing it.
func (s *Servers) Open(ws, root, dir string) (srv *Server, started bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := key{ws, root}
	if old := s.m[k]; old != nil && !old.exited() {
		return old, false, nil
	}
	srv, err = s.start(root, dir)
	if err != nil {
		return nil, false, err
	}
	if s.m == nil {
		s.m = map[key]*Server{}
	}
	s.m[k] = srv
	return srv, true, nil
}

func (s *Servers) start(root, dir string) (*Server, error) {
	find, timeout := s.Node, s.Timeout
	if find == nil {
		find = func() (string, error) { return proc.LookPath("node") }
	}
	if timeout == 0 {
		timeout = 20 * time.Second
	}
	node, err := find()
	if err != nil {
		return nil, errors.New("cannot find Node.js: install it to use Live Preview")
	}
	file, err := writeScript(dir)
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(node, file, root)
	cmd.Dir = root
	cmd.Env = proc.Env()
	proc.SetGroup(cmd)
	proc.SetHideWindow(cmd)
	// held open: the script exits when it closes, so a crash of Ayaz leaves no server behind
	if _, err := cmd.StdinPipe(); err != nil {
		return nil, err
	}
	out := &tail{found: make(chan string, 1)}
	cmd.Stdout, cmd.Stderr = out, out
	cmd.WaitDelay = grace // a grandchild that keeps the pipe open must not hang Wait
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	srv := &Server{cmd: cmd, done: make(chan struct{}), ready: make(chan struct{})}
	go func() {
		_ = proc.Reap(cmd, grace)
		close(srv.done)
	}()
	go func() {
		defer close(srv.ready)
		var reason string
		select {
		case srv.url = <-out.found:
			return
		case <-srv.done:
			reason = "it exited"
		case <-time.After(timeout):
			reason = fmt.Sprintf("no answer within %s", timeout)
			srv.Close()
		}
		srv.err = fmt.Errorf("preview did not start, %s:\n%s", reason, out)
	}()
	return srv, nil
}

// writeScript puts the embedded script and its styles module into dir. Written aside and renamed, so a running
// start never reads half of it.
func writeScript(dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	for _, name := range []string{"styles.mjs", "preview.mjs"} {
		data := script
		if name == "styles.mjs" {
			data = styles
		}
		tmp, err := os.CreateTemp(dir, ".preview-*")
		if err != nil {
			return "", err
		}
		defer os.Remove(tmp.Name())
		_, err = tmp.Write(data)
		if err = errors.Join(err, tmp.Close()); err != nil {
			return "", err
		}
		if err := os.Rename(tmp.Name(), filepath.Join(dir, name)); err != nil {
			return "", err
		}
	}
	return filepath.Join(dir, "preview.mjs"), nil
}

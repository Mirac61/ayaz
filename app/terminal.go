package app

import (
	"encoding/json"
	"log"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/pty"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Frames from the frontend on the "pty" stream: first byte is the kind.
const (
	frameInput  = 0 // rest: bytes for the shell
	frameResize = 1 // rest: JSON {cols, rows}
)

// termConfig is the first frame of a "pty" connection.
// WindowMs and MaxBytes are batching knobs for Spike S6; 0 means default.
type termConfig struct {
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
	WindowMs int    `json:"windowMs"`
	MaxBytes int    `json:"maxBytes"`
	WS       string `json:"ws"`  // workspace ID: the shell starts in its root; "" = home (spike views)
	Cmd      string `json:"cmd"` // run this through the login shell instead of an interactive shell, e.g. "lazygit"
	Dir      string `json:"dir"` // start here (an existing absolute folder) instead of the workspace root, see OSC 7
	// Changes to the environment (a debug adapter's runInTerminal): a value sets, null removes. Never logged.
	Env map[string]*string `json:"env"`
	// After the shell's last output, send its exit code as the OSC 777 sequence "ayaz-exit;<code>" (the agent's commands).
	ExitReport bool `json:"exitReport"`
}

// HandleTerminal serves one shell per "pty" stream connection.
func (s *WorkspaceService) HandleTerminal(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()
	var cfg termConfig
	if err := c.ReceiveJSON(&cfg); err != nil || cfg.Cols == 0 || cfg.Rows == 0 {
		return
	}
	if cfg.WindowMs == 0 {
		cfg.WindowMs = 4
	}
	if cfg.MaxBytes == 0 {
		cfg.MaxBytes = 16 << 10
	}
	shell := proc.Shell()
	dir, _ := os.UserHomeDir()
	if cfg.WS != "" {
		w, err := s.reg.Get(cfg.WS)
		if err != nil {
			return
		}
		dir = w.Root
	}
	dir = startDir(dir, cfg.Dir)
	sess, err := startTerm(dir, shell, cfg)
	if err != nil {
		log.Println("pty:", err)
		return
	}
	s.track(sess, cfg.WS, true)
	defer s.track(sess, cfg.WS, false)
	defer sess.Close()

	go func() {
		_ = pty.Batch(sess.Output(), c.Send, time.Duration(cfg.WindowMs)*time.Millisecond, cfg.MaxBytes)
		if cfg.ExitReport {
			_ = c.Send([]byte(exitReport(sess.ExitCode())))
		}
		c.Close() // shell exited: tell the frontend
	}()

	for {
		f, err := c.Receive()
		if err != nil || len(f) == 0 {
			return
		}
		switch f[0] {
		case frameInput:
			_, _ = sess.Write(f[1:])
		case frameResize:
			var sz termConfig
			if json.Unmarshal(f[1:], &sz) == nil && sz.Cols > 0 && sz.Rows > 0 {
				_ = sess.Resize(sz.Cols, sz.Rows)
			}
		}
	}
}

// exitReport is the sequence that carries a command's exit code to the terminal's owner; xterm ignores it on screen.
func exitReport(code int) string { return "\x1b]777;ayaz-exit;" + strconv.Itoa(code) + "\x07" }

// startTerm starts the connection's shell, or its command, with its environment changes.
func startTerm(dir, shell string, cfg termConfig) (*pty.Session, error) {
	cmd, env := cfg.Cmd, cfg.Env
	if cmd != "" && len(env) > 0 {
		cmd, env = proc.AfterProfiles(cmd, env, runtime.GOOS == "windows")
	}
	if runtime.GOOS != "windows" {
		env = withPath(env, proc.Path())
	}
	return pty.StartEnv(dir, cfg.Cols, cfg.Rows, env, shell, proc.ShellArgs(cmd)...)
}

// withPath is env with PATH set to path, unless env already sets or removes PATH. env itself is not changed.
func withPath(env map[string]*string, path string) map[string]*string {
	if _, set := env["PATH"]; set {
		return env
	}
	out := maps.Clone(env)
	if out == nil {
		out = map[string]*string{}
	}
	out["PATH"] = &path
	return out
}

// startDir is want if it is an existing absolute folder (where another shell had cd'ed to), else the default.
func startDir(def, want string) string {
	if st, err := os.Stat(want); filepath.IsAbs(want) && err == nil && st.IsDir() {
		return want
	}
	return def
}

func (s *WorkspaceService) track(sess *pty.Session, ws string, on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if on {
		s.terms[sess] = ws
	} else {
		delete(s.terms, sess)
	}
}

// ServiceShutdown hangs up every shell and server, so quitting leaves no processes behind (Wails calls it on quit).
func (s *WorkspaceService) ServiceShutdown() error {
	s.stop(func(string) bool { return true })
	closePlantUML()
	return nil
}

// stop closes the shells and language servers whose workspace matches. Collected under the lock, closed outside it,
// because a closing handler takes the lock to untrack itself.
func (s *WorkspaceService) stop(match func(ws string) bool) {
	s.mu.Lock()
	var terms []*pty.Session
	var servers []closer
	for t, ws := range s.terms {
		if match(ws) {
			terms = append(terms, t)
		}
	}
	for srv, ws := range s.servers {
		if match(ws) {
			servers = append(servers, srv)
		}
	}
	s.mu.Unlock()
	for _, t := range terms {
		t.Close()
	}
	for _, srv := range servers {
		srv.Close()
	}
}

// HandleEcho sends every frame straight back (Spike S7: stream overhead for LSP-like messages).
func HandleEcho(c *application.StreamConn) {
	defer c.Close()
	for {
		f, err := c.Receive()
		if err != nil || c.Send(f) != nil {
			return
		}
	}
}

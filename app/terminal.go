package app

import (
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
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
}

// HandleTerminal serves one shell per "pty" stream connection.
func (s *WorkspaceService) HandleTerminal(c *application.StreamConn) {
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

// startTerm starts the connection's shell, or its command, with its environment changes.
func startTerm(dir, shell string, cfg termConfig) (*pty.Session, error) {
	cmd, env := cfg.Cmd, cfg.Env
	if cmd != "" && len(env) > 0 {
		cmd, env = afterProfiles(cmd, env, runtime.GOOS == "windows")
	}
	return pty.StartEnv(dir, cfg.Cols, cfg.Rows, env, shell, proc.ShellArgs(cmd)...)
}

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// afterProfiles makes env win over the shell's profiles: the shell loads them, then runs a script that sets or removes
// the names again before cmd (POSIX shells hand it to /bin/sh, Windows' PowerShell runs it itself). The script travels
// in a variable, so no login shell has to quote it, and values stay in the environment, never in a command line.
func afterProfiles(cmd string, env map[string]*string, powershell bool) (string, map[string]*string) {
	// a prefix under which no configured name collides (Windows ignores case), so the helpers overwrite none of them
	prefix := "AYAZ_"
	for slices.ContainsFunc(slices.Collect(maps.Keys(env)), func(name string) bool {
		upper := strings.ToUpper(name)
		return upper == prefix+"RUN" || strings.HasPrefix(upper, prefix+"ENV_")
	}) {
		prefix += "X_"
	}
	carrier := prefix + "RUN"
	start, done := `exec /bin/sh -c 'eval "$`+carrier+`"'`, "unset "+carrier+"\n"
	// command: a readonly name such as UID then only prints an error instead of ending the script before cmd
	remove := "command unset %s\n"
	set := "command export %[1]s=\"$%[2]s\"\nunset %[2]s\n"
	if powershell {
		start, done = "Invoke-Expression $env:"+carrier, "Remove-Item Env:"+carrier+"\n"
		remove = "Remove-Item -ErrorAction SilentlyContinue Env:%s\n"
		set = "$env:%[1]s = $env:%[2]s\nRemove-Item Env:%[2]s\n"
	}
	out := maps.Clone(env)
	var script strings.Builder
	for i, name := range slices.Sorted(maps.Keys(env)) {
		switch value := env[name]; {
		case !envName.MatchString(name):
			// stays out of the script, which would run it as code; the process environment still has it
		case value == nil:
			fmt.Fprintf(&script, remove, name)
		case powershell && *value == "":
			// PowerShell 5.1 removes a variable set to "", so it stays as the process got it and a profile's value wins
		default:
			helper := fmt.Sprintf("%sENV_%d", prefix, i)
			out[helper] = value
			fmt.Fprintf(&script, set, name, helper)
		}
	}
	script.WriteString(done + cmd)
	run := script.String()
	out[carrier] = &run
	return start, out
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

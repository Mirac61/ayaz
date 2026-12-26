package app

import (
	"encoding/json"
	"log"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/pty"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Frames from the frontend on the "pty" stream: first byte is the kind.
const (
	frameInput  = 0 // rest: bytes for the shell
	frameResize = 1 // rest: JSON {cols, rows}
	frameClose  = 2 // explicit close from frontend (ends persistent PTY)
)

const ptyReplayMaxBytes = 64 << 10

var ptyDetachTimeout = 10 * time.Minute

type ptyEntry struct {
	id         string
	ws         string
	sess       *pty.Session
	exitReport bool

	mu         sync.Mutex
	sendMu     sync.Mutex
	connID     uint64
	send       func([]byte) error
	closeConn  func()
	detachTmr  *time.Timer
	replay     []byte
	closed     bool
	explicitly bool // frontend sent frameClose
}

func (e *ptyEntry) appendReplay(b []byte) {
	if len(b) == 0 {
		return
	}
	if len(b) >= ptyReplayMaxBytes {
		e.replay = append(e.replay[:0], b[len(b)-ptyReplayMaxBytes:]...)
		return
	}
	if over := len(e.replay) + len(b) - ptyReplayMaxBytes; over > 0 {
		e.replay = append(e.replay[:0], e.replay[over:]...)
	}
	e.replay = append(e.replay, b...)
}

// termConfig is the first frame of a "pty" connection.
// WindowMs and MaxBytes are batching knobs for Spike S6; 0 means default.
type termConfig struct {
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
	WindowMs int    `json:"windowMs"`
	MaxBytes int    `json:"maxBytes"`
	WS       string `json:"ws"`    // workspace ID: the shell starts in its root; "" = home (spike views)
	PtyID    string `json:"ptyId"` // optional persistent ID: lets a reconnected stream reattach to the same shell
	Cmd      string `json:"cmd"`   // run this through the login shell instead of an interactive shell, e.g. "lazygit"
	Dir      string `json:"dir"`   // start here (an existing absolute folder) instead of the workspace root, see OSC 7
	// Changes to the environment (a debug adapter's runInTerminal): a value sets, null removes. Never logged.
	Env map[string]*string `json:"env"`
	// After the shell's last output, send its exit code as the OSC 777 sequence "ayaz-exit;<code>" (the agent's commands).
	ExitReport bool `json:"exitReport"`
	// CloseOnly asks the server to close an existing persistent PTY without spawning a new shell if it is already gone.
	CloseOnly bool `json:"closeOnly"`
}

// HandleTerminal serves one shell per "pty" stream connection.
// When cfg.PtyID is set, a dropped connection detaches without killing the shell so a reconnected stream can reattach.
func (s *WorkspaceService) HandleTerminal(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()
	var cfg termConfig
	if err := c.ReceiveJSON(&cfg); err != nil {
		return
	}
	if cfg.CloseOnly {
		if cfg.PtyID == "" || len(cfg.PtyID) > 128 {
			return
		}
		if cfg.WS != "" {
			if _, err := s.reg.Get(cfg.WS); err != nil {
				return
			}
		}
		s.closePersistentTerminal(cfg.PtyID, cfg.WS)
		return
	}
	if cfg.Cols == 0 || cfg.Rows == 0 {
		return
	}
	if cfg.WindowMs == 0 {
		cfg.WindowMs = 4
	}
	if cfg.MaxBytes == 0 {
		cfg.MaxBytes = 16 << 10
	}
	if cfg.WS != "" {
		if _, err := s.reg.Get(cfg.WS); err != nil {
			return
		}
	}
	if cfg.PtyID != "" && cfg.Cmd == "" && !cfg.ExitReport && len(cfg.PtyID) <= 128 {
		s.servePersistentTerminal(c, cfg)
		return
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
		case frameClose:
			return
		}
	}
}

func (s *WorkspaceService) getOrStartPty(cfg termConfig) (*ptyEntry, bool, error) {
	s.mu.Lock()
	if s.ptySessions == nil {
		s.ptySessions = map[string]*ptyEntry{}
	}
	if existing, ok := s.ptySessions[cfg.PtyID]; ok {
		existing.mu.Lock()
		closed := existing.closed
		sameWS := existing.ws == cfg.WS
		existing.mu.Unlock()
		if !closed {
			s.mu.Unlock()
			if !sameWS {
				return nil, false, os.ErrPermission
			}
			return existing, true, nil
		}
	}
	s.mu.Unlock()

	shell := proc.Shell()
	dir, _ := os.UserHomeDir()
	if cfg.WS != "" {
		w, err := s.reg.Get(cfg.WS)
		if err != nil {
			return nil, false, err
		}
		dir = w.Root
	}
	dir = startDir(dir, cfg.Dir)
	sess, err := startTerm(dir, shell, cfg)
	if err != nil {
		return nil, false, err
	}
	entry := &ptyEntry{
		id:         cfg.PtyID,
		ws:         cfg.WS,
		sess:       sess,
		exitReport: cfg.ExitReport,
	}
	s.mu.Lock()
	if cfg.WS != "" {
		if _, err := s.reg.Get(cfg.WS); err != nil {
			s.mu.Unlock()
			sess.Close()
			return nil, false, err
		}
	}
	if s.ptySessions == nil {
		s.ptySessions = map[string]*ptyEntry{}
	}
	if existing, ok := s.ptySessions[cfg.PtyID]; ok {
		existing.mu.Lock()
		closed := existing.closed
		sameWS := existing.ws == cfg.WS
		existing.mu.Unlock()
		if !closed {
			s.mu.Unlock()
			sess.Close()
			if !sameWS {
				return nil, false, os.ErrPermission
			}
			return existing, true, nil
		}
	}
	s.ptySessions[cfg.PtyID] = entry
	s.terms[sess] = cfg.WS
	s.mu.Unlock()

	go s.pumpPty(entry, time.Duration(cfg.WindowMs)*time.Millisecond, cfg.MaxBytes)
	return entry, false, nil
}

func (s *WorkspaceService) pumpPty(entry *ptyEntry, window time.Duration, maxBytes int) {
	_ = pty.Batch(entry.sess.Output(), func(b []byte) error {
		entry.sendMu.Lock()
		defer entry.sendMu.Unlock()
		entry.mu.Lock()
		send := entry.send
		if send == nil {
			entry.appendReplay(b)
			entry.mu.Unlock()
			return nil
		}
		entry.mu.Unlock()
		if err := send(b); err != nil {
			entry.mu.Lock()
			entry.appendReplay(b)
			entry.mu.Unlock()
		}
		return nil
	}, window, maxBytes)

	exitCode := entry.sess.ExitCode()
	entry.mu.Lock()
	entry.closed = true
	if entry.detachTmr != nil {
		entry.detachTmr.Stop()
		entry.detachTmr = nil
	}
	send := entry.send
	closeConn := entry.closeConn
	entry.send = nil
	entry.closeConn = nil
	entry.mu.Unlock()

	if send != nil && entry.exitReport {
		_ = send([]byte(exitReport(exitCode)))
	}
	if closeConn != nil {
		closeConn()
	}
	s.removePty(entry)
	entry.sess.Close()
}

func (s *WorkspaceService) closePersistentTerminal(ptyID, ws string) {
	s.mu.Lock()
	entry, ok := s.ptySessions[ptyID]
	s.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	if entry.closed || entry.ws != ws {
		entry.mu.Unlock()
		return
	}
	entry.explicitly = true
	entry.closed = true
	if entry.detachTmr != nil {
		entry.detachTmr.Stop()
		entry.detachTmr = nil
	}
	closeConn := entry.closeConn
	entry.send = nil
	entry.closeConn = nil
	entry.mu.Unlock()

	if closeConn != nil {
		closeConn()
	}
	s.removePty(entry)
	entry.sess.Close()
}

func (s *WorkspaceService) removePty(entry *ptyEntry) {
	s.mu.Lock()
	if cur, ok := s.ptySessions[entry.id]; ok && cur == entry {
		delete(s.ptySessions, entry.id)
	}
	delete(s.terms, entry.sess)
	s.mu.Unlock()
}

func (s *WorkspaceService) servePersistentTerminal(c *application.StreamConn, cfg termConfig) {
	entry, reattached, err := s.getOrStartPty(cfg)
	if err != nil {
		log.Println("pty:", err)
		return
	}
	entry.sendMu.Lock()
	entry.mu.Lock()
	if entry.closed {
		entry.mu.Unlock()
		entry.sendMu.Unlock()
		return
	}
	var replay []byte
	if reattached && len(entry.replay) > 0 {
		replay = append([]byte(nil), entry.replay...)
	}
	entry.mu.Unlock()

	if len(replay) > 0 {
		if err := c.Send(replay); err != nil {
			entry.sendMu.Unlock()
			return
		}
	}

	entry.mu.Lock()
	if entry.closed {
		entry.mu.Unlock()
		entry.sendMu.Unlock()
		return
	}
	if entry.detachTmr != nil {
		entry.detachTmr.Stop()
		entry.detachTmr = nil
	}
	if reattached && len(replay) > 0 {
		entry.replay = nil
	}
	entry.connID++
	myID := entry.connID
	prevClose := entry.closeConn
	entry.send = c.Send
	entry.closeConn = func() { _ = c.Close() }
	entry.mu.Unlock()
	entry.sendMu.Unlock()

	if prevClose != nil {
		prevClose()
	}
	if reattached {
		_ = entry.sess.Resize(cfg.Cols, cfg.Rows)
	}

	defer func() {
		entry.mu.Lock()
		if entry.connID != myID {
			entry.mu.Unlock()
			return
		}
		entry.send = nil
		entry.closeConn = nil
		closeNow := entry.explicitly || entry.closed
		if !closeNow && ptyDetachTimeout > 0 {
			entry.detachTmr = time.AfterFunc(ptyDetachTimeout, func() {
				entry.mu.Lock()
				stillDetached := entry.connID == myID && !entry.closed
				if stillDetached {
					entry.closed = true
					entry.detachTmr = nil
				}
				entry.mu.Unlock()
				if stillDetached {
					s.removePty(entry)
					entry.sess.Close()
				}
			})
		}
		entry.mu.Unlock()
		if closeNow {
			s.removePty(entry)
			entry.sess.Close()
		}
	}()

	for {
		f, err := c.Receive()
		if err != nil || len(f) == 0 {
			return
		}
		switch f[0] {
		case frameInput:
			_, _ = entry.sess.Write(f[1:])
		case frameResize:
			var sz termConfig
			if json.Unmarshal(f[1:], &sz) == nil && sz.Cols > 0 && sz.Rows > 0 {
				_ = entry.sess.Resize(sz.Cols, sz.Rows)
			}
		case frameClose:
			entry.mu.Lock()
			entry.explicitly = true
			entry.mu.Unlock()
			return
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
	var entries []*ptyEntry
	var servers []closer
	for t, ws := range s.terms {
		if match(ws) {
			terms = append(terms, t)
		}
	}
	for id, e := range s.ptySessions {
		if match(e.ws) {
			entries = append(entries, e)
			delete(s.ptySessions, id)
		}
	}
	for srv, ws := range s.servers {
		if match(ws) {
			servers = append(servers, srv)
		}
	}
	s.mu.Unlock()
	for _, e := range entries {
		e.mu.Lock()
		e.closed = true
		if e.detachTmr != nil {
			e.detachTmr.Stop()
			e.detachTmr = nil
		}
		closeConn := e.closeConn
		e.send = nil
		e.closeConn = nil
		e.mu.Unlock()
		if closeConn != nil {
			closeConn()
		}
	}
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

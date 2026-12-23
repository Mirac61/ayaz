package app

import (
	"bytes"
	"encoding/json"
	"github.com/Mirac61/ayaz/internal/proc"
	"log"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/dap"
	"github.com/Mirac61/ayaz/internal/lsp"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Adapter name (from frontend/src/debug/adapters.ts) → command and mode.
type dapAdapter struct {
	binary  string
	command string
	check   string
	stdio   bool
}

func lldbAdapterSpec() dapAdapter {
	cmd := "lldb-dap"
	check := "lldb-dap --version 2>/dev/null"
	if runtime.GOOS == "darwin" {
		check = "lldb-dap --version 2>/dev/null || xcrun -f lldb-dap 2>/dev/null"
		cmd = "sh -c 'if command -v lldb-dap >/dev/null 2>&1; then exec lldb-dap; else exec xcrun lldb-dap; fi'"
	}
	return dapAdapter{binary: "lldb-dap", command: cmd, check: check, stdio: true}
}

var dapAdapters = map[string]dapAdapter{
	"go":      {binary: "dlv", command: "dlv dap --listen=127.0.0.1:0", stdio: false},
	"python":  {binary: "debugpy", command: "python3 -m debugpy.adapter", check: "python3 -m debugpy --version", stdio: true},
	"lldb":    lldbAdapterSpec(),
	"coreclr": {binary: "netcoredbg", command: "netcoredbg --interpreter=vscode", stdio: true},
}

// adapterEnabled reports whether the adapter may run: all but Delve and netcoredbg need a language pack that switches
// them on. GDB debugs what lldb does, so lldb's packs switch it on too.
func adapterEnabled(name string, packs []languagePack) bool {
	if name == "go" || name == "coreclr" {
		return true
	}
	if name == "gdb" {
		name = "lldb"
	}
	return slices.ContainsFunc(packs, func(p languagePack) bool { return p.Debugger == name })
}

// The debug server in front of GDB: OpenOCD, J-Link, pyOCD or QEMU. bin and args go to exec.Command, never a shell.
type dapServerConfig struct {
	Bin       string   `json:"bin"`
	Args      []string `json:"args"`
	Pattern   string   `json:"pattern"`
	Port      int      `json:"port"`
	TimeoutMs int      `json:"timeoutMs"`
}

type dapConfig struct {
	WS      string           `json:"ws"`
	Adapter string           `json:"adapter"`
	Gdb     string           `json:"gdb"`
	Server  *dapServerConfig `json:"server"`
}

// The base name decides, so a path with a space is fine, a shell metacharacter is not.
var gdbName = regexp.MustCompile(`^[A-Za-z0-9._+-]*gdb[A-Za-z0-9._+-]*$`)

func gdbProgramOK(path string) bool {
	base := filepath.Base(path)
	// cmd.exe expands %VAR% inside quotes, and a quote would end them.
	return !strings.ContainsAny(path, `"%`) && base != "" && base != "." && base != string(filepath.Separator) && gdbName.MatchString(base)
}

func serverProgramOK(path string) bool {
	base := strings.TrimSuffix(filepath.Base(path), ".exe")
	switch base {
	case "openocd", "JLinkGDBServer", "JLinkGDBServerCL", "JLinkGDBServerCLExe", "pyocd":
		return true
	}
	return strings.HasPrefix(base, "qemu-system-")
}

// A relative GDB path means relative to the workspace, not to the app's own folder; a bare name is left to PATH.
func resolveGdb(root, path string) string {
	if strings.ContainsAny(path, `/\`) && !filepath.IsAbs(path) {
		return filepath.Join(root, path)
	}
	return path
}

// gdbProbeTimeout bounds the Python probe, so a GDB that waits for input cannot hold the debug session.
var gdbProbeTimeout = 10 * time.Second

// gdbProbeGrace is how long a timed-out probe gets to end after SIGTERM before it is killed.
const gdbProbeGrace = time.Second

// The quotes keep a path with a space one word for the availability check; gdbProgramOK has rejected a `"` in it.
func gdbAvailable(shell, bin string) bool {
	return lsp.Available(shell, `"`+bin+`"`)
}

// GDB's DAP mode is written in Python; a GDB built without Python answers nothing.
func gdbDapOK(shell, bin string) bool {
	cmd := proc.Command(shell, quoteProgram(bin)+` -batch -ex "python print(1)"`)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Start(); err != nil {
		return false
	}
	var waitErr error
	done := make(chan struct{})
	go func() {
		waitErr = proc.Reap(cmd, gdbProbeGrace)
		close(done)
	}()
	select {
	case <-done:
		return waitErr == nil && strings.Contains(out.String(), "1")
	case <-time.After(gdbProbeTimeout):
		proc.EndWaited(cmd, done, gdbProbeGrace)
		return false
	}
}

// A program path with a space stays one word: the login shell takes single quotes, cmd.exe takes double ones.
func quoteProgram(path string) string {
	if runtime.GOOS == "windows" {
		return `"` + path + `"`
	}
	return "'" + strings.ReplaceAll(path, "'", `'\''`) + "'"
}

// HandleDAP serves one debug session per "dap" stream connection: a fresh adapter in the workspace's root, bare JSON
// messages in both directions (Go adds and strips the Content-Length framing). The session ends with the stream, the
// workspace or the app; the program being debugged goes down with the adapter's process group.
func (s *WorkspaceService) HandleDAP(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()
	var cfg dapConfig
	if err := c.ReceiveJSON(&cfg); err != nil {
		return
	}
	if cfg.Adapter == "" {
		cfg.Adapter = "go"
	}
	// Checked for every adapter: the server is started below whichever one was asked for.
	if cfg.Server != nil && !serverProgramOK(cfg.Server.Bin) {
		log.Println("dap: debug server not allowed:", cfg.Server.Bin)
		return
	}
	spec, ok := dapAdapters[cfg.Adapter]
	if cfg.Adapter == "gdb" {
		if !gdbProgramOK(cfg.Gdb) {
			log.Println("dap: gdb program not allowed:", cfg.Gdb)
			return
		}
		spec = dapAdapter{stdio: true} // binary and command follow, once the workspace is known
		ok = true
	}
	if !adapterEnabled(cfg.Adapter, languagePacks()) {
		log.Println("dap: debugging with", cfg.Adapter, "needs its language pack")
		return
	}
	if !ok {
		log.Println("dap: unknown adapter", cfg.Adapter)
		return
	}
	w, err := s.reg.Get(cfg.WS)
	if err != nil {
		return
	}
	shell := proc.Shell()
	if cfg.Adapter == "gdb" {
		spec.binary = resolveGdb(w.Root, cfg.Gdb)
		// again: the workspace folder is now part of the path
		if !gdbProgramOK(spec.binary) {
			log.Println("dap: gdb program not allowed:", spec.binary)
			return
		}
		spec.command = quoteProgram(spec.binary) + " --interpreter=dap"
	}
	available := false
	if cfg.Adapter == "gdb" {
		available = gdbAvailable(shell, spec.binary)
		if available && !gdbDapOK(shell, spec.binary) {
			emitLsp(LspStatus{WS: cfg.WS, Lang: spec.binary, State: "nodap", Command: spec.binary})
			return
		}
	} else if spec.check != "" {
		available = proc.ShellCommand(shell, spec.check).Run() == nil
	} else {
		available = lsp.Available(shell, spec.binary)
	}
	if !available {
		emitLsp(LspStatus{WS: cfg.WS, Lang: spec.binary, State: "missing", Command: spec.binary})
		return
	}
	var mu sync.Mutex // the adapter's messages and the program's output both go to c
	onOut := func(category, text string) {
		ev, _ := json.Marshal(map[string]any{"type": "event", "event": "output", "body": map[string]string{"category": category, "output": text}})
		mu.Lock()
		defer mu.Unlock()
		_ = c.Send(ev)
	}
	var srv *dap.Server
	if cfg.Server != nil {
		srv, err = dap.StartServer(
			w.Root,
			cfg.Server.Bin,
			cfg.Server.Args,
			dap.ServerReady{Pattern: cfg.Server.Pattern, Port: cfg.Server.Port, Timeout: time.Duration(cfg.Server.TimeoutMs) * time.Millisecond},
			onOut,
		)
		if err != nil {
			log.Println("dap: server:", err)
			onOut("stderr", err.Error()+"\n")
			return
		}
		if !s.trackServer(srv, cfg.WS, true) {
			srv.Close() // the workspace closed while the server started
			return
		}
		defer s.trackServer(srv, cfg.WS, false)
		defer srv.Close()
	}
	var a *dap.Adapter
	if spec.stdio {
		a, err = dap.StartStdio(w.Root, shell, spec.command, onOut)
	} else {
		a, err = dap.StartWithOutput(w.Root, shell, spec.command, onOut)
	}
	if err != nil {
		log.Println("dap:", err)
		return
	}
	s.trackServer(a, cfg.WS, true)
	defer s.trackServer(a, cfg.WS, false)
	defer a.Close()

	go func() {
		for {
			msg, err := a.Recv()
			if err == nil {
				mu.Lock()
				err = c.Send(msg)
				mu.Unlock()
			}
			if err != nil {
				c.Close() // the adapter ended: tell the frontend
				return
			}
		}
	}()
	for {
		f, err := c.Receive()
		if err != nil || a.Send(f) != nil {
			return
		}
	}
}

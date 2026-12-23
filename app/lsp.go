package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"github.com/Mirac61/ayaz/internal/proc"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/Mirac61/ayaz/internal/lsp"
	"github.com/Mirac61/ayaz/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Server name (from the frontend's extension table in lang/registry.ts) → command. A missing binary just ends the stream.
var lspServers = map[string]string{
	"gopls":      "gopls",
	"ts":         "typescript-language-server --stdio",
	"html":       "vscode-html-language-server --stdio",
	"css":        "vscode-css-language-server --stdio",
	"json":       "vscode-json-language-server --stdio",
	"yaml":       "yaml-language-server --stdio",
	"taplo":      "taplo lsp stdio",
	"dockerfile": "docker-langserver --stdio",
	"marksman":   "marksman server",
	"harper":     "harper-ls --stdio",
	// no file type of its own: the frontend starts it once per workspace for ghost completion
	"copilot": "copilot-language-server --stdio",
}

type lspConfig struct {
	WS   string `json:"ws"`
	Lang string `json:"lang"` // the server name
}

// LspStatus is the "lsp:status" event. State "missing": the server isn't installed;
// "nocdb": clangd runs without compile_commands.json, so it guesses the flags.
type LspStatus struct {
	WS      string `json:"ws"`
	Lang    string `json:"lang"`
	State   string `json:"state"`
	Command string `json:"command"`
}

// HandleLSP serves one language server per "lsp" stream connection. Frames are bare JSON in both directions;
// Go adds and strips the Content-Length framing. If the server dies the stream closes and the frontend
// reconnects. The frontend opens one stream per workspace and language and shares it between panes, so a server
// runs once per folder (shortcut: two windows on the same folder are two workspaces, with a server each).
func (s *WorkspaceService) HandleLSP(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()
	var cfg lspConfig
	if err := c.ReceiveJSON(&cfg); err != nil {
		return
	}
	user, packs := userServers(), languagePacks()
	command, ok := lookupServer(cfg.Lang, user, packs)
	w, err := s.reg.Get(cfg.WS)
	if !ok || err != nil {
		return
	}
	shell := proc.Shell()
	// a command from settings.json or a language pack is used as it is
	if _, custom := configuredServer(cfg.Lang, user, packs); cfg.Lang == "ts" && !custom {
		command = tsCommand(w.Root, command, func() bool { return globalTS7(shell) })
	}
	bin := proc.ProgramOf(command)
	if !proc.Available(w.Root, shell, command) {
		emitLsp(LspStatus{WS: cfg.WS, Lang: cfg.Lang, State: "missing", Command: bin})
		return
	}
	if cfg.Lang == "clangd" && !hasCompileDB(w.Root) {
		emitLsp(LspStatus{WS: cfg.WS, Lang: cfg.Lang, State: "nocdb", Command: bin})
	}
	srv, err := lsp.Start(w.Root, shell, projectCommand(cfg.Lang, command, w.Root))
	if err != nil {
		log.Println("lsp:", err)
		return
	}
	s.trackServer(srv, cfg.WS, true)
	defer s.trackServer(srv, cfg.WS, false)
	defer srv.Close()

	go func() {
		for {
			msg, err := srv.Recv()
			if err != nil || c.Send(msg) != nil {
				c.Close() // server exited: tell the frontend
				return
			}
		}
	}()
	for {
		f, err := c.Receive()
		if err != nil || srv.Send(f) != nil {
			return
		}
	}
}

// jdtls keeps its index in a data folder per project; outside the project so it doesn't show in the tree.
func projectCommand(server, command, root string) string {
	if server != "jdtls" {
		return command
	}
	cache, _ := os.UserCacheDir()
	sum := sha256.Sum256([]byte(root))
	return command + " -data '" + filepath.Join(cache, "ayaz", "jdtls", hex.EncodeToString(sum[:8])) + "'"
}

func emitLsp(st LspStatus) {
	if a := application.Get(); a != nil {
		a.Event.Emit("lsp:status", st)
	}
}

func userServers() map[string]string {
	text, err := readConfig("settings.json")
	if err != nil {
		return map[string]string{}
	}
	return parseUserServers(text)
}

// parseUserServers extracts server name → command from settings.json (JSONC). Broken input or bad entries
// return an empty map (or skip the bad entry) so Go stays quiet while the frontend reports the reason.
func parseUserServers(text string) map[string]string {
	out := map[string]string{}
	if strings.TrimSpace(text) == "" {
		return out
	}
	var root struct {
		Servers map[string]any `json:"servers"`
	}
	if err := json.Unmarshal([]byte(stripJSONC(text)), &root); err != nil {
		return out
	}
	for name, raw := range root.Servers {
		if strings.TrimSpace(name) == "" {
			continue
		}
		m, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		cmd, ok := m["command"].(string)
		if !ok || strings.TrimSpace(cmd) == "" {
			continue
		}
		out[name] = cmd
	}
	return out
}

// lookupServer picks the command for a server name: settings.json before a language pack before built-in.
func lookupServer(name string, user map[string]string, packs []languagePack) (string, bool) {
	if cmd, ok := configuredServer(name, user, packs); ok {
		return cmd, true
	}
	cmd, ok := lspServers[name]
	return cmd, ok
}

// configuredServer is the command from settings.json or a language pack, without the built-in fallback.
func configuredServer(name string, user map[string]string, packs []languagePack) (string, bool) {
	if cmd, ok := user[name]; ok && strings.TrimSpace(cmd) != "" {
		return cmd, true
	}
	for _, p := range packs {
		if p.Server != nil && p.Server.Name == name {
			return p.Server.Command, true
		}
	}
	return "", false
}

// stripJSONC removes // and /* */ comments and trailing commas outside strings, matching frontend stripJsonc.
func stripJSONC(text string) string {
	return stripJSONCPass(stripJSONCPass(text, false), true)
}

func stripJSONCPass(text string, commas bool) string {
	var b strings.Builder
	b.Grow(len(text))
	for i := 0; i < len(text); i++ {
		c := text[i]
		switch {
		case c == '"':
			j := i + 1
			for j < len(text) && text[j] != '"' {
				if text[j] == '\\' && j+1 < len(text) {
					j += 2
				} else {
					j++
				}
			}
			if j < len(text) {
				b.WriteString(text[i : j+1])
				i = j
			} else {
				b.WriteString(text[i:])
				i = len(text)
			}
		case commas:
			if c == ',' && trailingComma(text[i+1:]) {
				continue
			}
			b.WriteByte(c)
		case c == '/' && i+1 < len(text) && text[i+1] == '/':
			for i+1 < len(text) && text[i+1] != '\n' {
				i++
			}
		case c == '/' && i+1 < len(text) && text[i+1] == '*':
			end := strings.Index(text[i+2:], "*/")
			if end < 0 {
				i = len(text)
			} else {
				i += end + 3
			}
		default:
			b.WriteByte(c)
		}
	}
	return b.String()
}

func trailingComma(rest string) bool {
	for i := 0; i < len(rest); i++ {
		switch rest[i] {
		case ' ', '\t', '\r', '\n':
			continue
		case '}', ']':
			return true
		default:
			return false
		}
	}
	return false
}

// hasCompileDB reports whether clangd will find compile flags: in the root or build/, like clangd looks.
func hasCompileDB(root string) bool {
	for _, p := range []string{"compile_commands.json", "build/compile_commands.json", "compile_flags.txt"} {
		if _, err := os.Stat(filepath.Join(root, p)); err == nil {
			return true
		}
	}
	return false
}

// trackServer registers (on) or forgets srv. Registering fails, and registers nothing, once ws is closed: the
// caller must then close srv itself, because Close has already taken its snapshot of the workspace's servers.
func (s *WorkspaceService) trackServer(srv closer, ws string, on bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !on {
		delete(s.servers, srv)
		return true
	}
	if _, err := s.reg.Get(ws); err != nil {
		return false
	}
	s.servers[srv] = ws
	return true
}

// System headers clangd may jump into; missing ones are skipped by readLibrary.
var cIncludeRoots = []string{
	"/usr/include", "/usr/local/include", "/usr/lib/clang", "/usr/lib/gcc", "/opt/homebrew/include",
	"/Library/Developer/CommandLineTools", "/Applications/Xcode.app/Contents/Developer",
}

// libraryRoots are the folders a jump may lead into outside the workspace: the Go toolchain and module cache,
// and system headers. shortcut: asked once per process; TypeScript's lib.d.ts and jdtls' jdt:// URIs stay out.
var libraryRoots = sync.OnceValue(func() []string {
	shell := proc.Shell()
	out, _ := proc.Command(shell, "go env GOROOT GOMODCACHE").Output()
	return append(strings.Fields(string(out)), cIncludeRoots...)
})

// readLibrary reads a file the language server pointed to outside the workspace, only below one of roots.
// The frontend shows it read-only; WriteText still rejects absolute paths.
func readLibrary(roots []string, path string) (workspace.TextFile, error) {
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return workspace.TextFile{}, err
	}
	for _, r := range roots {
		if r, err := filepath.EvalSymlinks(r); err == nil && strings.HasPrefix(real, r+string(filepath.Separator)) {
			b, err := os.ReadFile(real)
			if err != nil {
				return workspace.TextFile{}, err
			}
			st, err := os.Stat(real)
			if err != nil {
				return workspace.TextFile{}, err
			}
			return workspace.TextFile{Path: path, Content: string(b), Mtime: st.ModTime().UnixMicro()}, nil
		}
	}
	return workspace.TextFile{}, workspace.ErrOutside
}

package acp

import (
	"bytes"
	"context"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

// npxSpec is a registry package with an optional plain version: no URL, path, range or shell character, since the
// spec goes into a shell command line (cmd.exe treats ^ and & specially).
var npxSpec = regexp.MustCompile(`^(@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*(@[\w.-]+)?$`)

// directPackage is the one package Direct rewrites: Zed's Claude adapter, whose bin is a plain Node script. Other
// packages may need npx's environment or a shebang of their own, so they keep npx.
const directPackage = "@agentclientprotocol/claude-agent-acp"

// resolveTimeout bounds the lookup; the first run downloads the package, the same download `npx -y` makes today.
var resolveTimeout = 2 * time.Minute

// Direct turns `npx -y @agentclientprotocol/claude-agent-acp [args]` into `node '<its bin script>' [args]`, so no
// npm process (about 100 MB) waits beside the agent for its whole life. The package is looked up through npx on every
// start, so updates arrive as before. Any other command, and any failure, gives the command back unchanged. ctx ends
// the lookup (the stream closed): the first run may still be downloading the package.
func Direct(ctx context.Context, dir, shell, command string) string {
	spec, rest, ok := npxCommand(command)
	if !ok || pkgName(spec) != directPackage {
		return command
	}
	ctx, cancel := context.WithTimeout(ctx, resolveTimeout)
	defer cancel()
	cmd := proc.Command(shell, "npx -y -p "+spec+" node -p process.env.PATH")
	cmd.Dir = dir
	// a grandchild that survives the kill (taskkill failed) must not hold the lookup open
	cmd.WaitDelay = 5 * time.Second
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Start(); err != nil {
		log.Println("acp: npx lookup:", err)
		return command
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			log.Println("acp: npx lookup:", err)
			return command
		}
	case <-ctx.Done():
		_ = proc.Kill(cmd)
		log.Println("acp: npx lookup stopped:", <-done)
		return command
	}
	// a login profile may print a greeting first: PATH is the last line
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	script := binScript(strings.TrimSpace(lines[len(lines)-1]), pkgName(spec))
	quoted, ok := quotePath(script)
	if script == "" || !ok {
		log.Println("acp: npx lookup found no script for", spec)
		return command
	}
	return strings.TrimSpace("node " + quoted + " " + rest)
}

// npxCommand splits `npx -y <spec> [args]` (or --yes); other npx flags are left to npx.
func npxCommand(command string) (spec, rest string, ok bool) {
	f := strings.Fields(command)
	if len(f) < 3 || f[0] != "npx" || (f[1] != "-y" && f[1] != "--yes") || !npxSpec.MatchString(f[2]) {
		return "", "", false
	}
	// walk the tokens in order: the spec may also occur inside "npx" or the flag
	rest = strings.TrimSpace(command)
	for _, tok := range f[:3] {
		rest = strings.TrimLeft(strings.TrimPrefix(rest, tok), " \t")
	}
	return f[2], rest, true
}

// pkgName drops the version: @scope/name@1.2 → @scope/name.
func pkgName(spec string) string {
	if i := strings.LastIndex(spec, "@"); i > 0 {
		return spec[:i]
	}
	return spec
}

// binScript finds the package next to a node_modules/.bin folder on PATH (npx puts its own first) and returns its bin
// script: the only one, or the one named like the package, as npx picks it. "" when there is none.
func binScript(path, pkg string) string {
	for _, dir := range filepath.SplitList(path) {
		if filepath.Base(dir) != ".bin" {
			continue
		}
		root := filepath.Join(filepath.Dir(dir), filepath.FromSlash(pkg))
		data, err := os.ReadFile(filepath.Join(root, "package.json"))
		if err != nil {
			continue
		}
		var p struct {
			Bin json.RawMessage `json:"bin"`
		}
		if json.Unmarshal(data, &p) != nil {
			return ""
		}
		var one string
		var many map[string]string
		if json.Unmarshal(p.Bin, &one) != nil {
			if json.Unmarshal(p.Bin, &many) != nil {
				return ""
			}
			one = many[filepath.Base(pkg)]
			if one == "" && len(many) == 1 {
				for _, v := range many {
					one = v
				}
			}
		}
		if one == "" {
			return ""
		}
		script := filepath.Join(root, filepath.FromSlash(one))
		if st, err := os.Stat(script); err != nil || st.IsDir() {
			return ""
		}
		return script
	}
	return ""
}

// quotePath quotes for the shell the agent runs in: double quotes for cmd.exe, single quotes otherwise. A path with a
// character those quotes don't keep literal is not rewritten: ' and \ (fish reads \ in single quotes), " and % (cmd.exe
// expands %NAME% inside quotes).
func quotePath(p string) (string, bool) {
	q, bad := "'", `'\`
	if runtime.GOOS == "windows" {
		q, bad = `"`, `"%`
	}
	if p == "" || strings.ContainsAny(p, bad) {
		return "", false
	}
	return q + p + q, true
}

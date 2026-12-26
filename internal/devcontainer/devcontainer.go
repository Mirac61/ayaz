// Package devcontainer opens a folder in the container its devcontainer.json describes: the official `devcontainer`
// CLI builds and starts it, Ayaz's server build runs inside, and `docker exec` carries the connection.
package devcontainer

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/remote"
)

const installHint = "install it with: npm install -g @devcontainers/cli"

// Configs lists the folder's devcontainer.json files, relative to dir, in the order the CLI prefers them.
func Configs(dir string) []string {
	var out []string
	for _, rel := range []string{".devcontainer/devcontainer.json", ".devcontainer.json"} {
		if info, err := os.Stat(filepath.Join(dir, filepath.FromSlash(rel))); err == nil && !info.IsDir() {
			out = append(out, rel)
		}
	}
	entries, err := os.ReadDir(filepath.Join(dir, ".devcontainer"))
	if err != nil {
		return out
	}
	for _, entry := range entries {
		rel := ".devcontainer/" + entry.Name() + "/devcontainer.json"
		if info, err := os.Stat(filepath.Join(dir, filepath.FromSlash(rel))); err == nil && !info.IsDir() {
			out = append(out, rel)
		}
	}
	return out
}

// Plan is what the user is asked about before anything runs. Hash is what the consent is given for.
type Plan struct {
	Hash  string   `json:"hash"`
	Lines []string `json:"lines"`
}

func check() error {
	if _, err := proc.LookPath("docker"); err != nil {
		return errors.New("docker is not installed or not on the PATH")
	}
	if _, err := proc.LookPath("devcontainer"); err != nil {
		return errors.New("the devcontainer CLI is missing, " + installHint)
	}
	return nil
}

// cli runs the devcontainer CLI and returns the last JSON line of its output; its log goes to log.
func cli(ctx context.Context, log io.Writer, args ...string) ([]byte, error) {
	var out bytes.Buffer
	tail := &tailWriter{}
	cmd := proc.ToolContext(ctx, "devcontainer", args...)
	cmd.Stdout = &out
	cmd.Stderr = tail
	if log != nil {
		cmd.Stderr = io.MultiWriter(tail, log)
	}
	// cancelling ends everything the CLI started: docker build and initializeCommand are its children
	proc.SetGroup(cmd)
	cmd.Cancel = func() error { return proc.Kill(cmd) }
	cmd.WaitDelay = time.Second
	err := cmd.Run()
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	last := []byte(lines[len(lines)-1])
	if err != nil {
		return nil, fmt.Errorf("devcontainer %s: %w: %s %s", args[0], err, last, tail.String())
	}
	return last, nil
}

type tailWriter struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tailWriter) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 2000 {
		t.buf = t.buf[len(t.buf)-2000:]
	}
	return len(p), nil
}

func (t *tailWriter) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.buf))
}

func base(dir, config string) []string {
	return []string{"--workspace-folder", dir, "--config", filepath.Join(dir, filepath.FromSlash(config))}
}

// Inspect reads the configuration without running anything of it (`read-configuration` runs no hooks).
func Inspect(ctx context.Context, dir, config string) (Plan, error) {
	if !slices.Contains(Configs(dir), config) {
		return Plan{}, errors.New("no such devcontainer.json")
	}
	if err := check(); err != nil {
		return Plan{}, err
	}
	raw, err := cli(ctx, nil, append([]string{"read-configuration"}, base(dir, config)...)...)
	if err != nil {
		return Plan{}, err
	}
	var res struct {
		Configuration map[string]json.RawMessage `json:"configuration"`
	}
	if err := json.Unmarshal(raw, &res); err != nil || res.Configuration == nil {
		return Plan{}, fmt.Errorf("devcontainer read-configuration: unexpected output %.200s", raw)
	}
	lines := []string{"This project's configuration can run commands on this computer."}
	for _, key := range []string{
		"initializeCommand", "onCreateCommand", "updateContentCommand", "postCreateCommand",
		"postStartCommand", "postAttachCommand", "mounts", "runArgs", "privileged",
		"capAdd", "securityOpt", "workspaceMount", "dockerComposeFile", "build", "dockerFile", "image", "features",
	} {
		if v, ok := res.Configuration[key]; ok {
			lines = append(lines, wrap(key+": "+string(v))...)
		}
	}
	hash, err := hashFiles(dir, config, res.Configuration)
	if err != nil {
		return Plan{}, err
	}
	return Plan{Hash: hash, Lines: lines}, nil
}

// wrap breaks a line into rows short enough to be shown whole: a command must not hide behind "…". Characters that
// could reorder or hide text are replaced.
func wrap(line string) []string {
	const width = 60
	runes := []rune(strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return '\ufffd'
	}, line))
	var out []string
	for len(runes) > width {
		out = append(out, string(runes[:width]))
		runes = append([]rune("    "), runes[width:]...)
	}
	return append(out, string(runes))
}

// referenced returns the Dockerfiles and Compose files the configuration names; they may lie outside .devcontainer.
func referenced(c map[string]json.RawMessage) []string {
	var out []string
	var one string
	var many []string
	if json.Unmarshal(c["dockerComposeFile"], &one) == nil && one != "" {
		out = append(out, one)
	} else if json.Unmarshal(c["dockerComposeFile"], &many) == nil {
		out = append(out, many...)
	}
	var build struct {
		Dockerfile string `json:"dockerfile"`
	}
	if json.Unmarshal(c["build"], &build) == nil && build.Dockerfile != "" {
		out = append(out, build.Dockerfile)
	}
	if json.Unmarshal(c["dockerFile"], &one) == nil && one != "" {
		out = append(out, one)
	}
	return out
}

func hashFiles(dir, config string, parsed map[string]json.RawMessage) (string, error) {
	files := []string{filepath.Join(dir, filepath.FromSlash(config))}
	err := filepath.WalkDir(filepath.Join(dir, ".devcontainer"), func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if files = append(files, p); len(files) > 200 {
			return errors.New(".devcontainer has more than 200 files")
		}
		return nil
	})
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	for _, ref := range referenced(parsed) {
		if filepath.IsAbs(ref) {
			files = append(files, ref)
		} else {
			files = append(files, filepath.Join(dir, filepath.Dir(filepath.FromSlash(config)), ref))
		}
	}
	const maxHashFileBytes = 10 << 20
	slices.Sort(files)
	h := sha256.New()
	for _, f := range slices.Compact(files) {
		info, err := os.Stat(f)
		if errors.Is(err, fs.ErrNotExist) {
			_, _ = fmt.Fprintf(h, "%q missing\n", f)
			continue
		} else if err != nil {
			return "", err
		}
		if !info.Mode().IsRegular() {
			return "", fmt.Errorf("cannot hash non-regular file %q", f)
		}
		if info.Size() > maxHashFileBytes {
			return "", fmt.Errorf("file %q exceeds %d bytes limit", f, maxHashFileBytes)
		}
		fh, err := os.Open(f)
		if err != nil {
			return "", err
		}
		data, err := io.ReadAll(io.LimitReader(fh, maxHashFileBytes+1))
		_ = fh.Close()
		if err != nil {
			return "", err
		}
		if len(data) > maxHashFileBytes {
			return "", fmt.Errorf("file %q exceeds %d bytes limit", f, maxHashFileBytes)
		}
		_, _ = fmt.Fprintf(h, "%q %d\n", f, len(data))
		h.Write(data)
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Options says what to open.
type Options struct {
	Dir, Config string
	Rebuild     bool
	Log         io.Writer     // the CLI's build output; may be nil
	Server      remote.Config // version and download location of the server binary
	Binary      string        // a local Linux server binary instead of the download (development, CI)
}

type upResult struct {
	Outcome     string `json:"outcome"`
	ContainerID string `json:"containerId"`
	User        string `json:"remoteUser"`
	Folder      string `json:"remoteWorkspaceFolder"`
}

// Session is a running server in a container and the local ports that lead to it.
type Session struct {
	LocalURL string
	Folder   string   // the workspace inside the container
	Warnings []string // forwardPorts that could not be opened here

	cancel    context.CancelFunc
	listeners []net.Listener
	stdin     io.WriteCloser
	done      chan struct{}
	once      sync.Once
}

// Close ends the server and the tunnels; the container keeps running.
func (s *Session) Close() error {
	s.once.Do(func() {
		for _, l := range s.listeners {
			_ = l.Close()
		}
		_ = s.stdin.Close()
		select {
		case <-s.done:
		case <-time.After(3 * time.Second):
		}
		s.cancel()
	})
	return nil
}

// parseForwardPorts normalizes "forwardPorts" entries: numbers, numeric strings, or "service:port".
func parseForwardPorts(entries []any) []string {
	var out []string
	for _, p := range entries {
		switch v := p.(type) {
		case float64:
			if v == float64(int(v)) && v >= 1 && v <= 65535 {
				out = append(out, "localhost:"+strconv.Itoa(int(v)))
			} else {
				out = append(out, fmt.Sprintf("%v", v))
			}
		case string:
			if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 65535 {
				out = append(out, "localhost:"+strconv.Itoa(n))
			} else {
				out = append(out, v)
			}
		}
	}
	return out
}

// forwardPorts reads "forwardPorts": numbers, or "service:port" for another Compose service.
func forwardPorts(ctx context.Context, o Options) []string {
	raw, err := cli(ctx, nil, append([]string{"read-configuration"}, base(o.Dir, o.Config)...)...)
	var res struct {
		Configuration struct {
			ForwardPorts []any `json:"forwardPorts"`
		} `json:"configuration"`
	}
	if err != nil || json.Unmarshal(raw, &res) != nil {
		return nil
	}
	return parseForwardPorts(res.Configuration.ForwardPorts)
}

// forward opens each port on this computer's loopback; one that is taken is reported, not fatal.
func (s *Session) forward(ctx context.Context, targets []string, proxy func(string) []string) {
	for _, target := range targets {
		_, port, err := net.SplitHostPort(target)
		if err != nil {
			s.Warnings = append(s.Warnings, "forwardPorts: cannot read "+target)
			continue
		}
		l, err := net.Listen("tcp", "127.0.0.1:"+port)
		if err != nil {
			s.Warnings = append(s.Warnings, "port "+port+" is taken on this computer, not forwarded")
			continue
		}
		s.listeners = append(s.listeners, l)
		go tunnel(ctx, l, proxy(target))
	}
}

func dockerExec(ctx context.Context, stdin io.Reader, args ...string) (string, error) {
	var out bytes.Buffer
	tail := &tailWriter{}
	cmd := proc.ToolContext(ctx, "docker", append([]string{"exec"}, args...)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = stdin, &out, tail
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("docker exec: %w: %s", err, tail.String())
	}
	return strings.TrimSpace(out.String()), nil
}

func userArgs(user string) []string {
	if user == "" {
		return nil
	}
	return []string{"-u", user}
}

// install puts the server into the remote user's cache. Piped through `docker exec` as that user: `docker cp` would
// make it root's and fails on tmpfs.
func install(ctx context.Context, up upResult, o Options) (string, error) {
	version := o.Server.Version
	if strings.ContainsAny(version, "/ ") || version == "" {
		return "", fmt.Errorf("invalid version %q", version)
	}
	run := append(userArgs(up.User), up.ContainerID, "sh", "-c")
	if o.Binary == "" {
		path, err := dockerExec(ctx, nil, append(run, `p="$HOME/.cache/ayaz/server-$1"; if [ -x "$p" ]; then echo "$p"; fi`, "sh", version)...)
		if err != nil || path != "" {
			return path, err
		}
	}
	var binary []byte
	if o.Binary != "" {
		var err error
		if binary, err = os.ReadFile(o.Binary); err != nil {
			return "", err
		}
	} else {
		uname, err := dockerExec(ctx, nil, up.ContainerID, "uname", "-sm")
		if err != nil {
			return "", err
		}
		goos, goarch, err := remote.ArchFromUname(uname)
		if err != nil {
			return "", err
		}
		if binary, err = remote.DownloadServer(ctx, goos, goarch, o.Server); err != nil {
			return "", err
		}
	}
	script := `d="$HOME/.cache/ayaz"; mkdir -p "$d" && cat >"$d/tmp.$$" && chmod 755 "$d/tmp.$$" && mv "$d/tmp.$$" "$d/server-$1" && echo "$d/server-$1"`
	return dockerExec(ctx, bytes.NewReader(binary), append([]string{"-i"}, append(run, script, "sh", version)...)...)
}

// A new container has no settings: without the first line every window would open on the first-start page.
// The server ends when its stdin does: killing the local `docker exec` would leave it running in the container.
const serve = `c="${XDG_CONFIG_HOME:-$HOME/.config}/ayaz"; [ -f "$c/settings.json" ] || { mkdir -p "$c" && echo '{"onboarded":true}' >"$c/settings.json"; }; exec 3<&0; "$0" --workspace "$1" & p=$!; (cat <&3 >/dev/null; kill $p) >/dev/null 2>&1 & wait $p`

// Start brings the container up and runs the server in it. The caller has the user's consent for o's Plan.
func Start(ctx context.Context, o Options) (*Session, error) {
	if err := check(); err != nil {
		return nil, err
	}
	args := append([]string{"up"}, base(o.Dir, o.Config)...)
	if o.Rebuild {
		args = append(args, "--remove-existing-container")
	}
	raw, err := cli(ctx, o.Log, args...)
	if err != nil {
		return nil, err
	}
	var up upResult
	if err := json.Unmarshal(raw, &up); err != nil || up.Outcome != "success" || up.ContainerID == "" {
		return nil, fmt.Errorf("devcontainer up: %.300s", raw)
	}
	bin, err := install(ctx, up, o)
	if err != nil {
		return nil, err
	}

	// the session outlives ctx, which only bounds the start
	life, cancel := context.WithCancel(context.Background())
	stop := context.AfterFunc(ctx, cancel)
	defer stop()
	// `devcontainer exec` gives the server the configuration's remoteEnv, so it finds the tools Features installed
	cmd := proc.ToolContext(life, "devcontainer", append(append([]string{"exec"}, base(o.Dir, o.Config)...), "sh", "-c", serve, bin, up.Folder)...)
	proc.SetGroup(cmd)
	cmd.Cancel = func() error { return proc.Kill(cmd) }
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	tail := &tailWriter{}
	cmd.Stderr = tail
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}
	s := &Session{Folder: up.Folder, cancel: cancel, stdin: stdin, done: make(chan struct{})}
	lines := make(chan string, 1)
	go func() {
		defer close(s.done)
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			if line := scanner.Text(); strings.HasPrefix(line, "AYAZ_URL=") {
				lines <- line
				break
			}
		}
		close(lines)
		_, _ = io.Copy(io.Discard, stdout)
		_ = cmd.Wait()
	}()
	fail := func(err error) (*Session, error) {
		_ = s.Close()
		return nil, err
	}
	var line string
	select {
	case line = <-lines:
	case <-time.After(60 * time.Second):
		return fail(errors.New("the server in the container did not start: " + tail.String()))
	case <-ctx.Done():
		return fail(ctx.Err())
	}
	_, port, token, err := remote.ParseAyazURL(line)
	if err != nil {
		return fail(fmt.Errorf("the server in the container did not start: %w %s", err, tail.String()))
	}
	proxy := func(target string) []string {
		return append(append([]string{"exec", "-i"}, userArgs(up.User)...), up.ContainerID, bin, "proxy", target)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fail(err)
	}
	s.listeners = append(s.listeners, l)
	go tunnel(life, l, proxy("127.0.0.1:"+strconv.Itoa(port)))
	s.LocalURL = fmt.Sprintf("http://%s/?token=%s", l.Addr(), token)
	s.forward(life, forwardPorts(ctx, o), proxy)
	return s, nil
}

// Package plugins runs WebAssembly plugins (test version): <dir>/<name>.wasm, an ordinary WASI program.
// Run with the single argument "commands", a plugin may print a manifest: {"commands":[{"id","title"}],"read":true}.
// Each command is then run with its id as the argument; "read" asks for the project folder, read-only.
// It reads the text on stdin. What it writes to stdout replaces the text; with nothing on stdout, stderr is shown
// as a message. A non-zero exit is an error. Without that it gets no files, and it never gets a network or an environment.
package plugins

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
	"github.com/tetratelabs/wazero/sys"
)

const (
	maxWasm   = 16 << 20
	maxText   = 4 << 20
	maxStderr = 4 << 10
	maxPages  = 1024 // 64 MiB
	timeout   = 5 * time.Second
)

// Compiling a Go plugin takes most of a second; the cache keeps the result until the app quits.
var cache = wazero.NewCompilationCache()

var validName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

// Result is what a plugin answered. NeedsRead: it did not run, the user has to allow the version with this Sum to
// read the project first.
type Result struct {
	Text      string `json:"text"`
	Replace   bool   `json:"replace"`
	NeedsRead bool   `json:"needsRead"`
	Sum       string `json:"sum"`
}

// Command is one entry a plugin's manifest offers.
type Command struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// Manifest is what a plugin says about itself; a plugin that says nothing has one unnamed command and reads nothing.
type Manifest struct {
	Commands []Command `json:"commands"`
	Read     bool      `json:"read"`
}

// Project is the folder a plugin may read, if the user allows its file (by sha256).
type Project struct {
	Root    string
	Allowed func(sum string) bool
}

// Asking a plugin for its manifest runs it, so the answer is kept per file content.
var manifests sync.Map

// List names the plugins in dir; a missing folder has none.
func List(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	names := []string{}
	for _, e := range entries {
		if name, ok := strings.CutSuffix(e.Name(), ".wasm"); ok && !e.IsDir() && validName.MatchString(name) {
			names = append(names, name)
		}
	}
	return names, nil
}

// Sums maps every plugin in dir to the sha256 of its file, so Settings can tell an outdated one.
func Sums(dir string) (map[string]string, error) {
	names, err := List(dir)
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, name := range names {
		if sum, err := sumFile(filepath.Join(dir, name+".wasm")); err == nil {
			out[name] = sum // an unreadable one has none: it shows as outdated
		}
	}
	return out, nil
}

func sumFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close() //nolint:errcheck // only read
	h := sha256.New()
	_, err = io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil)), err
}

// Install puts data at <dir>/<name>.wasm; the file that is there is replaced in one step or not at all.
func Install(dir, name string, data []byte) error {
	if !validName.MatchString(name) {
		return fmt.Errorf("invalid plugin name %q", name)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".install-*") // no .wasm: List never shows it
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) //nolint:errcheck // already renamed after a success
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync() // or a power cut could leave the renamed file empty
	}
	if err := errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), filepath.Join(dir, name+".wasm"))
}

// Remove deletes <dir>/<name>.wasm; a missing one is not an error.
func Remove(dir, name string) error {
	if !validName.MatchString(name) {
		return fmt.Errorf("invalid plugin name %q", name)
	}
	err := os.Remove(filepath.Join(dir, name+".wasm"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

// load reads <dir>/<name>.wasm and its sha256.
func load(dir, name string) (code []byte, sum string, err error) {
	if !validName.MatchString(name) {
		return nil, "", fmt.Errorf("invalid plugin name %q", name)
	}
	f, err := os.Open(filepath.Join(dir, name+".wasm"))
	if err != nil {
		return nil, "", err
	}
	defer f.Close()
	code, err = io.ReadAll(io.LimitReader(f, maxWasm+1))
	if err != nil {
		return nil, "", err
	}
	if len(code) > maxWasm {
		return nil, "", errors.New("plugin file too large (16 MB)")
	}
	h := sha256.Sum256(code)
	return code, hex.EncodeToString(h[:]), nil
}

// Describe returns the plugin's manifest; one that fails or answers anything else has none.
func Describe(ctx context.Context, dir, name string) Manifest {
	code, sum, err := load(dir, name)
	if err != nil {
		return Manifest{}
	}
	return describe(ctx, name, code, sum)
}

func describe(ctx context.Context, name string, code []byte, sum string) Manifest {
	if m, ok := manifests.Load(sum); ok {
		return m.(Manifest)
	}
	var m Manifest
	res, err := run(ctx, name, code, []string{name, "commands"}, "", nil)
	if ctx.Err() != nil {
		return Manifest{} // cut short from outside: ask again next time
	}
	if err == nil && res.Replace && json.Unmarshal([]byte(res.Text), &m) == nil {
		m.Commands = slices.DeleteFunc(m.Commands, func(c Command) bool {
			return !validName.MatchString(c.ID) || c.Title == ""
		})
	} else {
		m = Manifest{}
	}
	manifests.Store(sum, m)
	return m
}

// Run runs <dir>/<name>.wasm once. command is a manifest command's id, "" without one. project is nil where there is
// none to read.
func Run(ctx context.Context, dir, name, command, input string, project *Project) (Result, error) {
	if len(input) > maxText {
		return Result{}, errors.New("text too large for a plugin (4 MB)")
	}
	code, sum, err := load(dir, name)
	if err != nil {
		return Result{}, err
	}
	args := []string{name}
	if command != "" {
		args = append(args, command)
	}
	var files fs.FS
	if project != nil && describe(ctx, name, code, sum).Read {
		// the hash is of the bytes that run, so an updated file asks again
		if !project.Allowed(sum) {
			return Result{NeedsRead: true, Sum: sum}, nil
		}
		// os.Root refuses links that lead out of the project, and an fs.FS cannot be written to
		root, err := os.OpenRoot(project.Root)
		if err != nil {
			return Result{}, err
		}
		defer root.Close() //nolint:errcheck // only read
		files = root.FS()
	}
	return run(ctx, name, code, args, input, files)
}

func run(ctx context.Context, name string, code []byte, args []string, input string, files fs.FS) (Result, error) {
	var res Result
	// shortcut: decoding and compiling have neither a time nor a memory limit (a tiny crafted file can take gigabytes),
	// and maxPages bounds the linear memory only, not WebAssembly tables or the call stack (wazero has no limit for
	// them); run plugins in their own process before loading ones you did not write.
	r := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().
		WithCompilationCache(cache).WithCloseOnContextDone(true).WithMemoryLimitPages(maxPages))
	defer func() { _ = r.Close(context.Background()) }()
	if _, err := wasi_snapshot_preview1.Instantiate(ctx, r); err != nil {
		return res, err
	}
	compiled, err := r.CompileModule(ctx, code)
	if err != nil {
		return res, fmt.Errorf("plugin %s: %w", name, err)
	}

	// The limit counts running time, not compiling. It also covers a start section.
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	stdout, stderr := &capped{max: maxText}, &capped{max: maxStderr}
	config := wazero.NewModuleConfig().WithArgs(args...)
	if files != nil {
		config = config.WithFSConfig(wazero.NewFSConfig().WithFSMount(files, "/"))
	}
	_, err = r.InstantiateModule(ctx, compiled, config.
		WithStdin(strings.NewReader(input)).WithStdout(stdout).WithStderr(stderr))
	if stdout.full {
		return res, fmt.Errorf("plugin %s: answer too large (4 MB)", name)
	}
	message := strings.TrimSpace(string(stderr.b))
	var exit *sys.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == sys.ExitCodeDeadlineExceeded {
		return res, fmt.Errorf("plugin %s: %w (%s)", name, context.DeadlineExceeded, timeout)
	}
	if err != nil && (exit == nil || exit.ExitCode() != 0) {
		first, _, _ := strings.Cut(message, "\n") // a panic prints its whole stack
		return res, fmt.Errorf("plugin %s: %w %s", name, err, first)
	}
	// Nothing on stdout never replaces the text: a silent plugin must not empty the file.
	if len(stdout.b) == 0 {
		return Result{Text: message}, nil
	}
	return Result{Text: string(stdout.b), Replace: true}, nil
}

// capped keeps at most max bytes of a plugin's output, so it cannot fill the host's memory.
type capped struct {
	b    []byte
	max  int
	full bool
}

func (c *capped) Write(p []byte) (int, error) {
	n := min(len(p), c.max-len(c.b))
	c.b = append(c.b, p[:n]...)
	c.full = c.full || n < len(p)
	return len(p), nil
}

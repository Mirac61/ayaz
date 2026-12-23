// Package plugins runs WebAssembly plugins (test version): <dir>/<name>.wasm, an ordinary WASI program.
// It reads the text on stdin. What it writes to stdout replaces the text; with nothing on stdout, stderr is shown
// as a message. A non-zero exit is an error. It gets no files, no network, no arguments and no environment.
package plugins

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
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

// Result is what a plugin answered.
type Result struct {
	Text    string `json:"text"`
	Replace bool   `json:"replace"`
}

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

// Run loads <dir>/<name>.wasm and runs it once.
func Run(ctx context.Context, dir, name, input string) (Result, error) {
	var res Result
	if !validName.MatchString(name) {
		return res, fmt.Errorf("invalid plugin name %q", name)
	}
	if len(input) > maxText {
		return res, errors.New("text too large for a plugin (4 MB)")
	}
	f, err := os.Open(filepath.Join(dir, name+".wasm"))
	if err != nil {
		return res, err
	}
	defer f.Close()
	code, err := io.ReadAll(io.LimitReader(f, maxWasm+1))
	if err != nil {
		return res, err
	}
	if len(code) > maxWasm {
		return res, errors.New("plugin file too large (16 MB)")
	}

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
	_, err = r.InstantiateModule(ctx, compiled, wazero.NewModuleConfig().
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

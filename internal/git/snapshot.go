package git

import (
	"bytes"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/Mirac61/ayaz/internal/proc"
)

// Change is one file that differs between a snapshot and the working tree now. Status is "M", "A" or "D".
type Change struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}

// Snapshot is the tree object of the whole working tree (tracked and untracked files, not ignored ones) as it is now.
// It is built in a temporary copy of the index, so the index, the stash list and the files stay as they are; the objects
// are loose and unreachable, and git collects them later. "" outside a repository.
func Snapshot(root string) (string, error) {
	if b, err := Branch(root); err != nil || b == "" {
		return "", err
	}
	idx, ok, err := run(root, "rev-parse", "--path-format=absolute", "--git-path", "index")
	if err != nil || !ok {
		return "", err
	}
	tmp, err := os.CreateTemp("", "ayaz-index-*")
	if err != nil {
		return "", err
	}
	tmp.Close()
	defer os.Remove(tmp.Name())
	// a copy warms git's stat cache, so only files that changed are read again; no index yet (a new repo) is fine
	if src, err := os.Open(strings.TrimSpace(string(idx))); err == nil {
		f, err := os.OpenFile(tmp.Name(), os.O_WRONLY|os.O_TRUNC, 0o600)
		if err == nil {
			_, err = io.Copy(f, src)
			f.Close()
		}
		src.Close()
		if err != nil {
			return "", err
		}
	}
	env := []string{"GIT_INDEX_FILE=" + tmp.Name()}
	if _, ok, err := runEnv(root, env, "add", "-A"); err != nil || !ok {
		return "", errors.Join(err, errors.New("git add -A failed in the snapshot index"))
	}
	out, ok, err := runEnv(root, env, "write-tree")
	if err != nil || !ok {
		return "", errors.Join(err, errors.New("git write-tree failed: "+strings.TrimSpace(string(out))))
	}
	return strings.TrimSpace(string(out)), nil
}

// ChangedSince lists the files that differ from the snapshot tree, paths relative to root, sorted by path.
func ChangedSince(root, snap string) ([]Change, error) {
	if err := checkRev(snap); err != nil {
		return nil, err
	}
	now, err := Snapshot(root)
	if err != nil || now == "" || now == snap {
		return nil, err
	}
	out, ok, err := run(root, "diff-tree", "-r", "-z", "--name-status", "--no-renames", "--relative", snap, now)
	if err != nil || !ok {
		return nil, errors.Join(err, errors.New("git diff-tree failed: "+strings.TrimSpace(string(out))))
	}
	// status NUL path NUL status NUL path NUL …
	f := strings.Split(strings.TrimRight(string(out), "\x00"), "\x00")
	var list []Change
	for i := 0; i+1 < len(f); i += 2 {
		list = append(list, Change{Path: f[i+1], Status: f[i][:1]})
	}
	return list, nil
}

// RestoreFile puts rel back as it is in the snapshot tree: its text, or no file if the snapshot has none.
func RestoreFile(root, snap, rel string) error {
	if err := checkRev(snap); err != nil {
		return err
	}
	p := filepath.Join(root, filepath.FromSlash(rel))
	spec := snap + ":./" + filepath.ToSlash(rel)
	if _, ok, err := run(root, "cat-file", "-e", "--end-of-options", spec); err != nil {
		return err
	} else if !ok {
		return os.RemoveAll(p)
	}
	out, ok, err := run(root, "cat-file", "blob", "--end-of-options", spec)
	if err != nil || !ok {
		return errors.Join(err, errors.New("git cat-file failed for "+rel))
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	// an existing file keeps its permissions
	return os.WriteFile(p, out, 0o644)
}

// runEnv is run with more environment variables.
func runEnv(dir string, env []string, args ...string) (out []byte, ok bool, err error) {
	cmd := proc.Tool("git", append([]string{"-C", dir}, args...)...)
	proc.SetHideWindow(cmd)
	cmd.Env = append(cmd.Env, env...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err = cmd.Run()
	if _, exit := errors.AsType[*exec.ExitError](err); exit {
		return append(stdout.Bytes(), stderr.Bytes()...), false, nil
	}
	return stdout.Bytes(), err == nil, err
}

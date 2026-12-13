// Package git asks the git program about a workspace: its branch and a file's text at HEAD. No library, so the
// user's git config (worktrees, safe.directory) applies as on the command line.
package git

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

// run runs git in dir. A non-zero exit (not a repo, no such path) is ok=false; a missing git binary is an error.
func run(dir string, args ...string) (out []byte, ok bool, err error) {
	return runStdin(dir, "", args...)
}

// runStdin is run with text on git's standard input.
func runStdin(dir, stdin string, args ...string) (out []byte, ok bool, err error) {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = proc.Env()
	proc.SetHideWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	err = cmd.Run()
	if _, exit := errors.AsType[*exec.ExitError](err); exit {
		// git's reason for the error message: commit explains itself on stdout, push and pull on stderr
		return append(stdout.Bytes(), stderr.Bytes()...), false, nil
	}
	return stdout.Bytes(), err == nil, err
}

// Branch is HEAD's branch, the short SHA when detached, "" outside a repository.
func Branch(root string) (string, error) {
	out, ok, err := run(root, "symbolic-ref", "--short", "-q", "HEAD")
	if err != nil || ok {
		return strings.TrimSpace(string(out)), err
	}
	out, ok, err = run(root, "rev-parse", "--short", "HEAD")
	if !ok {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// Head is the file's text at HEAD; rel is relative to root, which may be a subfolder of the repository.
// tracked=false: the file is new, untracked, or root is no repository.
func Head(root, rel string) (text string, tracked bool, err error) {
	// "HEAD:./x" is relative to -C, so a subfolder needs no prefix.
	out, ok, err := run(root, "show", "HEAD:./"+filepath.ToSlash(rel))
	if !ok {
		return "", false, err
	}
	return string(out), true, nil
}

// Poll is how often Watch looks at the repository's HEAD, index and reflog.
const Poll = time.Second

// Watch calls fn when HEAD, the index, the reflog or a fetched upstream changes, until ctx is cancelled. The file
// watcher skips .git/, and a commit or fetch from the terminal changes no working file, so this is how the gutter,
// the branch and the push/pull counts learn about it.
// Outside a repository it waits for root/.git to appear (git init), then calls fn once and watches that.
func Watch(ctx context.Context, root string, fn func()) {
	gitDir := func() string {
		out, ok, _ := run(root, "rev-parse", "--absolute-git-dir")
		if ok {
			d := strings.TrimSpace(string(out))
			if d != "" {
				return filepath.Clean(d)
			}
		}
		// Fallback: standard repository folder if rev-parse failed (e.g. dubious ownership).
		d := filepath.Join(root, ".git")
		if fi, err := os.Stat(d); err == nil && fi.IsDir() {
			return d
		}
		return ""
	}
	// The stash reflog (a drop touches nothing else) is shared by all worktrees, so a linked one has it elsewhere.
	stashLog := func(dir string) string {
		out, ok, _ := run(root, "rev-parse", "--path-format=absolute", "--git-path", "logs/refs/stash")
		if p := strings.TrimSpace(string(out)); ok && p != "" {
			return p
		}
		return filepath.Join(dir, "logs", "refs", "stash")
	}
	// A fetch in the terminal moves the upstream and writes no worktree file: FETCH_HEAD and packed-refs (both in the
	// common git folder, so a linked worktree finds them there) are what tells Watch about a new pull.
	gitPath := func(dir, rel string) string {
		out, ok, _ := run(root, "rev-parse", "--path-format=absolute", "--git-path", rel)
		if p := strings.TrimSpace(string(out)); ok && p != "" {
			return p
		}
		return filepath.Join(dir, rel)
	}
	// A fetch in another worktree writes that worktree's FETCH_HEAD and may add a loose ref under refs/remotes/,
	// so the upstream ref itself has to be watched as well: the push/pull counts come from it.
	upstreamRef := func() string {
		out, ok, _ := run(root, "rev-parse", "--symbolic-full-name", "@{u}")
		if p := strings.TrimSpace(string(out)); ok && p != "" {
			return p
		}
		return ""
	}
	var files []string
	upstream := ""
	watched := func(dir string) {
		if dir != "" {
			files = []string{
				filepath.Join(dir, "HEAD"), filepath.Join(dir, "index"), filepath.Join(dir, "logs", "HEAD"), stashLog(dir),
				gitPath(dir, "FETCH_HEAD"), gitPath(dir, "packed-refs"),
				// A branch switch and a push -u change the upstream configuration.
				gitPath(dir, "config"),
			}
			upstream = upstreamRef()
			if upstream != "" {
				files = append(files, gitPath(dir, upstream))
			}
		}
	}
	dir := gitDir()
	watched(dir)
	stamp := func() string {
		var b strings.Builder
		for _, f := range files {
			if fi, err := os.Stat(f); err == nil {
				fmt.Fprint(&b, fi.ModTime().UnixNano(), fi.Size())
			}
			b.WriteByte(0)
		}
		return b.String()
	}
	last := stamp()
	t := time.NewTicker(Poll)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if dir == "" {
				// A stat instead of running git every second in a folder that isn't a repository.
				if _, err := os.Stat(filepath.Join(root, ".git")); err != nil {
					continue
				}
				if dir = gitDir(); dir == "" {
					continue
				}
				watched(dir)
				last = stamp()
				fn()
			} else if s := stamp(); s != last {
				// A branch switch or push -u points @{u} at another ref: watch that one from now on.
				if ref := upstreamRef(); ref != upstream {
					watched(dir)
					last = stamp()
				} else {
					last = s
				}
				fn()
			}
		}
	}
}

// Status is the working tree's state per path below root, relative to root with "/": "M" changed (staged or not),
// "A" added, "?" untracked, "!" ignored, "U" conflict. A folder that is untracked or ignored as a whole comes as
// one entry without the trailing "/". Deleted files are left out (the tree can't show them). Empty outside a repository.
func Status(root string) (map[string]string, error) {
	out, ok, err := run(root, "rev-parse", "--show-prefix")
	if !ok {
		return map[string]string{}, err
	}
	prefix := strings.TrimSpace(string(out))
	// No optional locks: status would otherwise refresh the index under index.lock, and a git add or commit
	// in the terminal at the same moment fails ("Another git process seems to be running").
	out, ok, err = run(root, "--no-optional-locks", "status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=normal", "--", ".")
	if !ok {
		return map[string]string{}, err
	}
	st := map[string]string{}
	fields := strings.Split(string(out), "\x00")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		if len(f) < 4 {
			continue
		}
		x, y, path := f[0], f[1], f[3:]
		if strings.ContainsAny(f[:2], "RC") {
			i++ // the next field is the old path; either column, ` R` is a worktree rename (git add -N)
		}
		// Porcelain paths are relative to the repository, whatever -C says.
		rel, inside := strings.CutPrefix(strings.TrimSuffix(path, "/"), prefix)
		if !inside || rel == "" {
			continue
		}
		switch {
		case x == '!':
			st[rel] = "!"
		case x == '?':
			st[rel] = "?"
		case x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D'):
			st[rel] = "U"
		case y == 'D' || (x == 'D' && y == ' '):
			// deleted: not in the tree
		case x == 'A' || x == 'R' || x == 'C':
			st[rel] = "A"
		default:
			st[rel] = "M"
		}
	}
	return st, nil
}

package git

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// LogCommit is a commit with the parents the graph needs. Refs are branch, remote and tag names pointing at it.
type LogCommit struct {
	Hash    string   `json:"hash"`
	Short   string   `json:"short"`
	Author  string   `json:"author"`
	Time    int64    `json:"time"`
	Subject string   `json:"subject"`
	Parents []string `json:"parents"`
	Refs    []string `json:"refs"`
}

// CommitFile is a file touched by a commit; OldPath is set for renames and copies.
type CommitFile struct {
	Status  string `json:"status"`
	Path    string `json:"path"`
	OldPath string `json:"oldPath"`
}

// Revisions come from the frontend: only a (short) hash with an optional ^ or ~N, never an option or a ref name.
var revRe = regexp.MustCompile(`^[0-9a-f]{4,64}(\^|~[0-9]+)?$`)

func checkRev(rev string) error {
	if !revRe.MatchString(rev) {
		return errors.New("invalid revision: " + rev)
	}
	return nil
}

// Log returns the newest commits in --topo-order: HEAD and its upstream, or with all every branch (not stashes).
// limit is 1..500, 0 means 100. Outside a repository or without commits it returns an empty slice and no error.
func Log(root string, all bool, limit int) ([]LogCommit, error) {
	if limit <= 0 {
		limit = 100
	}
	limit = min(limit, 500)
	// NUL is the only byte a commit text cannot contain; the encoding overrides i18n.logOutputEncoding.
	args := []string{"log", "--topo-order", fmt.Sprintf("-n%d", limit), "--encoding=UTF-8", "-z",
		logFormat, "HEAD"}
	if all {
		args = append(args, "--branches", "--remotes")
	} else if _, ok, _ := run(root, "rev-parse", "--verify", "-q", "@{upstream}"); ok {
		args = append(args, "@{upstream}")
	}
	out, ok, err := run(root, args...)
	if err != nil || !ok {
		return []LogCommit{}, err
	}
	return parseLog(out), nil
}

const logFormat = "--format=%H%x00%h%x00%an%x00%at%x00%s%x00%P%x00%D"

func parseLog(out []byte) []LogCommit {
	commits := []LogCommit{}
	for f := strings.Split(string(out), "\x00"); len(f) >= 7; f = f[7:] {
		t, _ := strconv.ParseInt(f[3], 10, 64)
		c := LogCommit{Hash: f[0], Short: f[1], Author: f[2], Time: t, Subject: f[4],
			Parents: strings.Fields(f[5]), Refs: []string{}}
		for r := range strings.SplitSeq(f[6], ",") {
			r = strings.TrimPrefix(strings.TrimSpace(r), "HEAD -> ")
			if r != "" && r != "HEAD" {
				c.Refs = append(c.Refs, r)
			}
		}
		commits = append(commits, c)
	}
	return commits
}

// FileLog returns the newest commits that touched rel (relative to root), following renames. limit is 1..500,
// 0 means 100. A file git does not know, no repository or no commits give an empty slice and no error.
func FileLog(root, rel string, limit int) ([]LogCommit, error) {
	if limit <= 0 {
		limit = 100
	}
	limit = min(limit, 500)
	out, ok, err := run(root, "log", "--follow", fmt.Sprintf("-n%d", limit), "--encoding=UTF-8", "-z", logFormat,
		"--end-of-options", "HEAD", "--", "./"+filepath.ToSlash(rel))
	if err != nil || !ok {
		return []LogCommit{}, err
	}
	return parseLog(out), nil
}

// LineLog returns the newest commits that changed the lines from..to (1-based) of rel as committed at HEAD.
// limit is 1..500, 0 means 100. Unlike FileLog it fails when git cannot follow the range (untracked file, no such line).
func LineLog(root, rel string, from, to, limit int) ([]LogCommit, error) {
	if from < 1 || to < from {
		return nil, fmt.Errorf("invalid line range: %d..%d", from, to)
	}
	if limit <= 0 {
		limit = 100
	}
	limit = min(limit, 500)
	// -L takes no pathspec: the path is part of the option, and -s keeps the patches out
	out, ok, err := run(root, "log", "-s", fmt.Sprintf("-L%d,%d:./%s", from, to, filepath.ToSlash(rel)),
		fmt.Sprintf("-n%d", limit), "--encoding=UTF-8", "-z", logFormat, "--end-of-options", "HEAD")
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errors.New(strings.TrimSpace(string(out)))
	}
	return parseLog(out), nil
}

// Files returns the files rev touched, against its first parent for merges. Paths are relative to root,
// which may be a subfolder of the repository (files outside it are left out).
func Files(root, rev string) ([]CommitFile, error) {
	if err := checkRev(rev); err != nil {
		return nil, err
	}
	out, ok, err := run(root, "show", "--name-status", "-z", "--format=", "-M", "--first-parent", "--relative", "--end-of-options", rev)
	files := []CommitFile{}
	if err != nil || !ok {
		return files, err
	}
	// -z: "M\0path\0" or "R100\0old\0new\0"
	f := bytes.Split(out, []byte{0})
	for i := 0; i < len(f) && len(f[i]) > 0; {
		c := CommitFile{Status: string(f[i][:1])}
		n := 2
		if c.Status == "R" || c.Status == "C" {
			n = 3
		}
		if i+n > len(f) {
			break
		}
		c.Path = filepath.ToSlash(string(f[i+n-1]))
		if n == 3 {
			c.OldPath = filepath.ToSlash(string(f[i+1]))
		}
		files = append(files, c)
		i += n
	}
	return files, nil
}

// FileAt is rel (relative to root) as it was at rev. ok=false: the file did not exist there.
func FileAt(root, rel, rev string) (text string, ok bool, err error) {
	if err := checkRev(rev); err != nil {
		return "", false, err
	}
	out, ok, err := run(root, "show", "--end-of-options", rev+":./"+filepath.ToSlash(rel))
	if !ok {
		return "", false, err
	}
	return string(out), true, nil
}

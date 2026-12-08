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
	args := []string{"log", "--topo-order", fmt.Sprintf("-n%d", limit),
		"--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%P%x1f%D%x1e", "HEAD"}
	if all {
		args = append(args, "--branches", "--remotes")
	} else if _, ok, _ := run(root, "rev-parse", "--verify", "-q", "@{upstream}"); ok {
		args = append(args, "@{upstream}")
	}
	out, ok, err := run(root, args...)
	commits := []LogCommit{}
	if err != nil || !ok {
		return commits, err
	}
	for rec := range strings.SplitSeq(string(out), "\x1e") {
		f := strings.Split(strings.TrimLeft(rec, "\n"), "\x1f")
		if len(f) < 7 {
			continue
		}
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
	return commits, nil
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

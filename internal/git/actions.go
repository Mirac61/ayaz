package git

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// FileStatus describes the status of a single file in the repository.
type FileStatus struct {
	Path     string `json:"path"`     // relative to workspace root with "/"
	Status   string `json:"status"`   // "M", "A", "D", "?", "U", "R"
	Staged   bool   `json:"staged"`   // true if changes are staged in the index
	Unstaged bool   `json:"unstaged"` // true if working tree has changes or is untracked

	// Line counts for the sidebar: each side is against HEAD or the index, so a file staged and edited again has both.
	StagedAdditions   int `json:"stagedAdditions"`
	StagedDeletions   int `json:"stagedDeletions"`
	UnstagedAdditions int `json:"unstagedAdditions"`
	UnstagedDeletions int `json:"unstagedDeletions"`
}

// StatusDetailed returns each changed, untracked, or conflicted file with staged/unstaged breakdown.
func StatusDetailed(root string) ([]FileStatus, error) {
	prefix, ok, err := showPrefix(root)
	if !ok {
		return nil, err
	}

	out, ok, err := run(root, "--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ".")
	if !ok {
		return nil, err
	}

	var results []FileStatus
	fields := strings.Split(string(out), "\x00")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		if len(f) < 4 {
			continue
		}
		x, y, path := f[0], f[1], f[3:]
		if strings.ContainsAny(f[:2], "RC") { // either column: ` R` is a worktree rename (git add -N)
			i++ // next field is the old path
		}
		rel, inside := strings.CutPrefix(strings.TrimSuffix(path, "/"), prefix)
		if !inside || rel == "" {
			continue
		}

		// Ignored files are skipped in detailed status
		if x == '!' {
			continue
		}

		isUntracked := x == '?' && y == '?'
		isConflicted := x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D')
		isStaged := !isUntracked && x != ' ' && x != '?'
		isUnstaged := isUntracked || (y != ' ' && y != '?')

		status := "M"
		switch {
		case isConflicted:
			status = "U"
		case isUntracked:
			status = "?"
		case x == 'D' || y == 'D':
			status = "D"
		case x == 'A' || y == 'A':
			status = "A"
		case x == 'R' || y == 'R':
			status = "R"
		}

		results = append(results, FileStatus{
			Path:     filepath.ToSlash(rel),
			Status:   status,
			Staged:   isStaged,
			Unstaged: isUnstaged,
		})
	}

	// The status command has the files; these two diffs bring the line counts the panel shows next to each one.
	staged := lineStats(root, true)
	unstaged := lineStats(root, false)
	for i := range results {
		f := &results[i]
		if f.Staged {
			if s, ok := staged[f.Path]; ok {
				f.StagedAdditions, f.StagedDeletions = s[0], s[1]
			}
		}
		if f.Unstaged {
			if s, ok := unstaged[f.Path]; ok {
				f.UnstagedAdditions, f.UnstagedDeletions = s[0], s[1]
			}
			// Untracked files are not in a diff; their size is the file's own line count.
			if f.Status == "?" && f.UnstagedAdditions == 0 {
				f.UnstagedAdditions = addedLines(filepath.Join(root, filepath.FromSlash(f.Path)))
			}
		}
	}

	return results, nil
}

// lineStats maps paths to added and deleted lines, staged (index against HEAD) or unstaged (worktree against index).
func lineStats(root string, cached bool) map[string][2]int {
	args := []string{"-c", "core.quotepath=false", "diff", "--numstat", "--no-renames", "--relative"}
	if cached {
		args = append(args, "--cached")
	}
	args = append(args, "--")
	out, ok, _ := run(root, args...)
	if !ok {
		return nil
	}
	stats := make(map[string][2]int)
	for _, line := range strings.Split(string(out), "\n") {
		parts := strings.SplitN(line, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		added, errA := strconv.Atoi(parts[0])
		deleted, errD := strconv.Atoi(parts[1])
		if errA != nil || errD != nil {
			continue // binary files report "-"
		}
		stats[filepath.ToSlash(parts[2])] = [2]int{added, deleted}
	}
	return stats
}

// addedLines counts a file's lines for an untracked file; binary, empty, or >1 MiB files count as 0.
func addedLines(path string) int {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > 1<<20 {
		return 0
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 || bytes.IndexByte(data, 0) >= 0 {
		return 0
	}
	n := bytes.Count(data, []byte{'\n'})
	if data[len(data)-1] != '\n' {
		n++
	}
	return n
}

// StageFile stages path in the git index.
func StageFile(root, rel string) error {
	p := filepath.ToSlash(rel)
	out, ok, err := run(root, "add", "-A", "--", p)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git add %q failed: %s", p, strings.TrimSpace(string(out)))
	}
	return nil
}

// UnstageFile removes path's staged changes from the git index.
func UnstageFile(root, rel string) error {
	p := filepath.ToSlash(rel)
	_, ok, err := run(root, "restore", "--staged", "--", p)
	if err == nil && ok {
		return nil
	}
	out, ok, err := run(root, "reset", "HEAD", "--", p)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git unstage %q failed: %s", p, strings.TrimSpace(string(out)))
	}
	return nil
}

// DiscardFile restores the file at rel to HEAD (or deletes it if untracked).
func DiscardFile(root, rel string) error {
	p := filepath.ToSlash(rel)
	if untracked(root, p) {
		return os.RemoveAll(filepath.Join(root, filepath.FromSlash(rel)))
	}

	// Tracked file: restore both staged and working tree to HEAD
	lit := ":(literal)" + p
	_, ok, err := run(root, "restore", "--staged", "--worktree", "--", lit)
	if err == nil && ok {
		return nil
	}
	out, ok, err := run(root, "checkout", "HEAD", "--", lit)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git discard %q failed: %s", p, strings.TrimSpace(string(out)))
	}
	return nil
}

// untracked reports whether the file p (relative to root, with "/") is untracked: one git process for that path,
// not the status of the whole repository.
func untracked(root, p string) bool {
	if p == "" || p == "." {
		return false
	}
	prefix, ok, _ := showPrefix(root)
	if !ok {
		return false
	}
	out, ok, err := run(root, "--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ":(literal)"+p)
	if err != nil || !ok {
		return false
	}
	// "?? path": porcelain paths start at the repository's top; skip rename source fields that carry no status prefix.
	want := "?? " + prefix + p
	fields := strings.Split(string(out), "\x00")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		if len(f) >= 4 && strings.ContainsAny(f[:2], "RC") {
			i++
			continue
		}
		if f == want {
			return true
		}
	}
	return false
}

// StageAll stages all changes in root.
func StageAll(root string) error {
	out, ok, err := run(root, "add", "-A", ".")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git add -A failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// UnstageAll unstages all staged changes in root.
func UnstageAll(root string) error {
	_, ok, err := run(root, "restore", "--staged", ".")
	if err == nil && ok {
		return nil
	}
	out, ok, err := run(root, "reset", "HEAD")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git reset HEAD failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// Commit creates a new git commit with message from staged changes.
func Commit(root, msg string) error {
	m := strings.TrimSpace(msg)
	if m == "" {
		return fmt.Errorf("commit message cannot be empty")
	}
	out, ok, err := run(root, "commit", "-m", m)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git commit failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// Push pushes commits in root to its remote tracking branch.
func Push(root string) error {
	out, ok, err := run(root, "push")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git push failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// Pull pulls changes from the remote tracking branch into root.
func Pull(root string) error {
	out, ok, err := run(root, "pull")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git pull failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// Fetch fetches updates from remote without merging.
func Fetch(root string) error {
	out, ok, err := run(root, "fetch")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git fetch failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// Rebase rebases the current branch on its upstream branch.
func Rebase(root string) error {
	out, ok, err := run(root, "pull", "--rebase")
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git pull --rebase failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// BranchInfo describes a local or remote-only branch for the branch picker.
type BranchInfo struct {
	Name   string `json:"name"`
	Remote bool   `json:"remote"`
	Merged bool   `json:"merged"`
}

// Branches lists the local branches, the most recently committed first, then remote branches that have no local one
// (as "origin/x"; Checkout makes the local branch from them).
func Branches(root string) ([]string, error) {
	list, err := BranchList(root)
	if err != nil {
		return nil, err
	}
	names := make([]string, len(list))
	for i, b := range list {
		names[i] = b.Name
	}
	return names, nil
}

// BranchList lists local branches (most recent commit first) then remote-only branches,
// marking whether each branch is already merged into the repository's base branch.
func BranchList(root string) ([]BranchInfo, error) {
	out, ok, err := run(root, "for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes")
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, fmt.Errorf("git for-each-ref failed: %s", strings.TrimSpace(string(out)))
	}
	baseRef := baseBranchRef(root)
	baseShort := baseBranchShort(baseRef)
	merged := mergedRefs(root, baseRef)

	local := []BranchInfo{}
	localNames := map[string]bool{}
	var remote []BranchInfo
	for _, ref := range strings.Fields(string(out)) {
		if name, ok := strings.CutPrefix(ref, "refs/heads/"); ok {
			localNames[name] = true
			protected := name == "main" || name == "master" || name == baseShort
			local = append(local, BranchInfo{
				Name:   name,
				Remote: false,
				Merged: merged[ref] && !protected,
			})
		} else if name, ok := strings.CutPrefix(ref, "refs/remotes/"); ok && !strings.HasSuffix(name, "/HEAD") {
			_, short, _ := strings.Cut(name, "/")
			protected := short == "main" || short == "master" || short == baseShort
			remote = append(remote, BranchInfo{
				Name:   name,
				Remote: true,
				Merged: merged[ref] && !protected,
			})
		}
	}
	for _, r := range remote {
		_, short, _ := strings.Cut(r.Name, "/")
		if !localNames[short] {
			local = append(local, r)
		}
	}
	return local, nil
}

func baseBranchRef(root string) string {
	if out, ok, err := run(root, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"); err == nil && ok {
		if ref := strings.TrimSpace(string(out)); ref != "" {
			return ref
		}
	}
	for _, cand := range []string{"refs/heads/main", "refs/heads/master"} {
		if _, ok, err := run(root, "show-ref", "--verify", "--quiet", cand); err == nil && ok {
			return cand
		}
	}
	return "HEAD"
}

func baseBranchShort(ref string) string {
	if name, ok := strings.CutPrefix(ref, "refs/heads/"); ok {
		return name
	}
	if name, ok := strings.CutPrefix(ref, "refs/remotes/"); ok {
		_, short, _ := strings.Cut(name, "/")
		return short
	}
	return ""
}

func mergedRefs(root, baseRef string) map[string]bool {
	out, ok, err := run(root, "for-each-ref", "--merged="+baseRef, "--format=%(refname)", "refs/heads", "refs/remotes")
	if err != nil || !ok {
		return nil
	}
	m := make(map[string]bool)
	for _, ref := range strings.Fields(string(out)) {
		m[ref] = true
	}
	return m
}

// Checkout switches root to a branch from Branches; "origin/x" creates the local x tracking it.
// Git refuses when local changes would be overwritten.
func Checkout(root, branch string) error {
	// Only a real branch goes to git, so a name can never act as an option.
	args := []string{"switch", branch}
	if _, ok, err := run(root, "show-ref", "--verify", "--quiet", "refs/heads/"+branch); err != nil {
		return err
	} else if !ok {
		if _, ok, err := run(root, "show-ref", "--verify", "--quiet", "refs/remotes/"+branch); err != nil || !ok {
			if err == nil {
				err = fmt.Errorf("no branch %q", branch)
			}
			return err
		}
		_, short, _ := strings.Cut(branch, "/")
		args = []string{"switch", "--track", "-c", short, branch}
	}
	out, ok, err := run(root, args...)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git switch failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// CreateBranch makes a branch at HEAD and switches to it.
func CreateBranch(root, name string) error {
	// check-ref-format also refuses a leading "-", so the name can never act as an option.
	if _, ok, err := run(root, "check-ref-format", "--branch", name); err != nil || !ok {
		if err == nil {
			err = fmt.Errorf("%q is not a valid branch name", name)
		}
		return err
	}
	out, ok, err := run(root, "switch", "-c", name)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git switch failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// DeleteBranch safely deletes a merged local branch (git branch -d).
func DeleteBranch(root, name string) error {
	if _, ok, err := run(root, "show-ref", "--verify", "--quiet", "refs/heads/"+name); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("no local branch %q", name)
	}
	out, ok, err := run(root, "branch", "-d", "--", name)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git branch -d failed: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

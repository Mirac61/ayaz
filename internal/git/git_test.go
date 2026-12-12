package git

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// repo makes a repository with one commit: a.txt and sub/b.txt.
func repo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	root := t.TempDir()
	write(t, filepath.Join(root, "a.txt"), "a\n")
	write(t, filepath.Join(root, "sub", "b.txt"), "b\n")
	gitIn(t, root, "init", "-q", "-b", "main")
	gitIn(t, root, "config", "user.name", "t")
	gitIn(t, root, "config", "user.email", "t@t")
	gitIn(t, root, "add", ".")
	gitIn(t, root, "commit", "-q", "-m", "init")
	return root
}

func gitIn(t *testing.T, dir string, args ...string) {
	t.Helper()
	if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func write(t *testing.T, path, s string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestBranch(t *testing.T) {
	root := repo(t)
	if b, err := Branch(root); err != nil || b != "main" {
		t.Errorf("Branch = %q, %v; want main", b, err)
	}
	gitIn(t, root, "checkout", "-q", "--detach")
	if b, _ := Branch(root); len(b) < 7 {
		t.Errorf("detached Branch = %q, want a short SHA", b)
	}
	if b, err := Branch(t.TempDir()); err != nil || b != "" {
		t.Errorf("Branch outside a repo = %q, %v; want empty", b, err)
	}
}

func TestHead(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "changed\n")
	write(t, filepath.Join(root, "new.txt"), "new\n")
	os.Remove(filepath.Join(root, "sub", "b.txt"))
	cases := []struct {
		root, rel, text string
		tracked         bool
	}{
		{root, "a.txt", "a\n", true},
		{root, "new.txt", "", false},
		{root, "sub/b.txt", "b\n", true}, // deleted in the working tree, still at HEAD
		{filepath.Join(root, "sub"), "b.txt", "b\n", true},
		{t.TempDir(), "a.txt", "", false},
	}
	for _, c := range cases {
		text, tracked, err := Head(c.root, c.rel)
		if err != nil || text != c.text || tracked != c.tracked {
			t.Errorf("Head(%s, %s) = %q, %v, %v; want %q, %v", c.root, c.rel, text, tracked, err, c.text, c.tracked)
		}
	}
}

func TestStage(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "sub", "c.txt"), "1\n2\n3\n")
	gitIn(t, root, "add", ".")
	gitIn(t, root, "commit", "-q", "-m", "c")
	gitIn(t, root, "checkout", "-q", "-b", "other")
	write(t, filepath.Join(root, "sub", "c.txt"), "1\ntheirs\n3\n")
	gitIn(t, root, "commit", "-qam", "theirs")
	gitIn(t, root, "checkout", "-q", "main")
	write(t, filepath.Join(root, "sub", "c.txt"), "1\nours\n3\n")
	gitIn(t, root, "commit", "-qam", "ours")
	// the merge stops on the conflict, which is what we want
	_ = exec.Command("git", "-C", root, "merge", "other").Run()
	for n, want := range map[int]string{1: "1\n2\n3\n", 2: "1\nours\n3\n", 3: "1\ntheirs\n3\n"} {
		for _, dir := range []string{root, filepath.Join(root, "sub")} {
			rel := "sub/c.txt"
			if dir != root {
				rel = "c.txt"
			}
			if text, ok, err := Stage(dir, rel, n); err != nil || !ok || text != want {
				t.Errorf("Stage(%s, %s, %d) = %q, %v, %v; want %q", dir, rel, n, text, ok, err, want)
			}
		}
	}
	// a file that is not in conflict has no stages
	if _, ok, err := Stage(root, "a.txt", 2); err != nil || ok {
		t.Errorf("Stage of a clean file: ok=%v err=%v, want ok=false", ok, err)
	}
	for _, n := range []int{0, 4} {
		if _, _, err := Stage(root, "a.txt", n); err == nil {
			t.Errorf("Stage(n=%d) gave no error", n)
		}
	}
}

func TestWatch(t *testing.T) {
	root := repo(t)
	hit := make(chan struct{}, 1)
	go Watch(t.Context(), root, func() {
		select {
		case hit <- struct{}{}:
		default:
		}
	})
	time.Sleep(100 * time.Millisecond) // let Watch take its first stamp
	gitIn(t, root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "two")
	select {
	case <-hit:
	case <-time.After(3 * Poll):
		t.Fatal("no change seen after a commit")
	}
}

// M37: a folder that becomes a repository after opening (git init) is picked up without a reopen.
func TestWatchSeesGitInit(t *testing.T) {
	root := t.TempDir()
	hit := make(chan struct{}, 1)
	go Watch(t.Context(), root, func() {
		select {
		case hit <- struct{}{}:
		default:
		}
	})
	time.Sleep(100 * time.Millisecond)
	gitIn(t, root, "init", "-q")
	select {
	case <-hit:
	case <-time.After(3 * Poll):
		t.Fatal("git init not seen")
	}
}

func TestStatus(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "gone.txt"), "g\n")
	gitIn(t, root, "add", "gone.txt")
	gitIn(t, root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "gone")
	write(t, filepath.Join(root, ".gitignore"), "build/\n*.log\n")
	write(t, filepath.Join(root, "a.txt"), "changed\n")
	write(t, filepath.Join(root, "sub", "new.txt"), "n\n")
	write(t, filepath.Join(root, "staged.txt"), "s\n")
	gitIn(t, root, "add", "staged.txt")
	write(t, filepath.Join(root, "build", "out.bin"), "x")
	write(t, filepath.Join(root, "sub", "x.log"), "x")
	write(t, filepath.Join(root, "fresh", "f.txt"), "f\n")
	gitIn(t, root, "rm", "-q", "gone.txt")

	st, err := Status(root)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"a.txt": "M", "sub/new.txt": "?", "staged.txt": "A", "build": "!", "sub/x.log": "!", "fresh": "?", ".gitignore": "?",
	}
	if len(st) != len(want) {
		t.Errorf("Status = %v, want %v", st, want)
	}
	for p, c := range want {
		if st[p] != c {
			t.Errorf("Status[%q] = %q, want %q", p, st[p], c)
		}
	}

	// A subfolder as the workspace: paths relative to it, nothing from outside.
	sub, _ := Status(filepath.Join(root, "sub"))
	if len(sub) != 2 || sub["new.txt"] != "?" || sub["x.log"] != "!" {
		t.Errorf("Status(sub) = %v", sub)
	}
	if st, err := Status(t.TempDir()); err != nil || len(st) != 0 {
		t.Errorf("Status outside a repo = %v, %v", st, err)
	}
}

func TestLineBlame(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "a\nsecond\n")
	gitIn(t, root, "add", ".")
	gitIn(t, root, "-c", "user.name=Ada", "-c", "user.email=ada@x", "commit", "-q", "-m", "add second")

	first, ok, err := LineBlame(root, "a.txt", "", 1)
	if err != nil || !ok || !first.Committed || first.Author != "t" || first.Summary != "init" || len(first.Hash) != 8 {
		t.Fatalf("line 1 = %+v, %v, %v", first, ok, err)
	}
	second, _, _ := LineBlame(root, "a.txt", "", 2)
	if second.Author != "Ada" || second.Summary != "add second" || second.Time == 0 || second.Hash == first.Hash {
		t.Fatalf("line 2 = %+v", second)
	}

	// An unsaved buffer: the changed line isn't committed, the others still are, and the file's own subfolder works.
	edited, ok, err := LineBlame(root, "a.txt", "a\nsecond, edited\n", 2)
	if err != nil || !ok || edited.Committed || edited.Hash != "" {
		t.Fatalf("edited line = %+v, %v, %v", edited, ok, err)
	}
	if kept, _, _ := LineBlame(root, "a.txt", "a\nsecond, edited\n", 1); kept.Author != "t" {
		t.Fatalf("unchanged line = %+v", kept)
	}
	sub, ok, _ := LineBlame(filepath.Join(root, "sub"), "b.txt", "", 1)
	if !ok || sub.Summary != "init" {
		t.Fatalf("in a subfolder = %+v, %v", sub, ok)
	}

	// Not tracked, no such line, no repository: nothing to show, no error.
	write(t, filepath.Join(root, "new.txt"), "x\n")
	if _, ok, err := LineBlame(root, "new.txt", "", 1); ok || err != nil {
		t.Fatalf("untracked: ok=%v err=%v", ok, err)
	}
	if _, ok, _ := LineBlame(root, "a.txt", "", 99); ok {
		t.Fatal("line past the end")
	}
	if _, ok, err := LineBlame(t.TempDir(), "a.txt", "", 1); ok || err != nil {
		t.Fatalf("no repository: ok=%v err=%v", ok, err)
	}
}

func TestApplyHunkStagesAndUnstages(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "a\n")
	write(t, filepath.Join(root, "sub", "b.txt"), "b1\nb2\nb3\n")
	gitIn(t, root, "add", ".")
	gitIn(t, root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "three lines")

	staged := func(dir string) string {
		out, err := exec.Command("git", "-C", dir, "diff", "--cached", "-U0").Output()
		if err != nil {
			t.Fatal(err)
		}
		return string(out)
	}
	// Stage "b2 → B2" from the subfolder (the patch's path must start at the repository's top).
	sub := filepath.Join(root, "sub")
	hunk := "@@ -2 +2 @@\n-b2\n+B2\n"
	if err := ApplyHunk(sub, "b.txt", hunk, false); err != nil {
		t.Fatal(err)
	}
	if got := staged(root); !contains(got, "-b2\n+B2\n") || contains(got, "\n-b1") || contains(got, "\n+b1") {
		t.Fatalf("staged:\n%s", got)
	}
	if idx, ok, _ := Index(sub, "b.txt"); !ok || idx != "b1\nB2\nb3\n" {
		t.Fatalf("Index = %q, %v", idx, ok)
	}
	// An insertion and a deletion, zero context: "-N,0" is after line N.
	if err := ApplyHunk(sub, "b.txt", "@@ -3,0 +4 @@\n+b4\n", false); err != nil {
		t.Fatal(err)
	}
	if err := ApplyHunk(sub, "b.txt", "@@ -1 +0,0 @@\n-b1\n", false); err != nil {
		t.Fatal(err)
	}
	if idx, _, _ := Index(sub, "b.txt"); idx != "B2\nb3\nb4\n" {
		t.Fatalf("Index after insert and delete = %q", idx)
	}
	// Unstage the first change: the patch is written the way the index looks now (reverse).
	if err := ApplyHunk(sub, "b.txt", "@@ -1 +1 @@\n-b2\n+B2\n", true); err != nil {
		t.Fatalf("unstage: %v", err)
	}
	if idx, _, _ := Index(sub, "b.txt"); idx != "b2\nb3\nb4\n" {
		t.Fatalf("Index after unstage = %q", idx)
	}
	if b, _ := os.ReadFile(filepath.Join(sub, "b.txt")); string(b) != "b1\nb2\nb3\n" {
		t.Fatalf("the working file changed: %q", b) // the index only
	}
	// A hunk that doesn't fit says why and changes nothing.
	if err := ApplyHunk(sub, "b.txt", "@@ -1 +1 @@\n-nope\n+x\n", false); err == nil {
		t.Fatal("a hunk that doesn't match was accepted")
	}
	if _, ok, _ := Index(sub, "missing.txt"); ok {
		t.Fatal("Index of a file that isn't there")
	}
}

func contains(s, sub string) bool { return strings.Contains(s, sub) }

func TestStatusListsAWorktreeRenameOnce(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "a\n")
	// `git add -N` after a rename gives " R": the old path follows as its own field and must not be read as a file.
	if err := os.Rename(filepath.Join(root, "a.txt"), filepath.Join(root, "third.txt")); err != nil {
		t.Fatal(err)
	}
	gitIn(t, root, "add", "-N", "third.txt")

	st, err := Status(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := st["xt"]; ok {
		t.Errorf("Status = %v, read the old path as the file %q", st, "xt")
	}
	if _, ok := st["third.txt"]; !ok {
		t.Errorf("Status = %v, missing third.txt", st)
	}

	detailed, err := StatusDetailed(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range detailed {
		if f.Path == "xt" || f.Path == "a.txt" {
			t.Errorf("StatusDetailed = %+v, unexpected %q", detailed, f.Path)
		}
	}
}

func TestSummarize(t *testing.T) {
	root := repo(t)
	s, err := Summarize(root)
	if err != nil || !s.Repo || s.Branch != "main" || len(s.Changed) != 0 {
		t.Fatalf("clean repo: %+v, %v", s, err)
	}
	write(t, filepath.Join(root, "a.txt"), "changed\n")
	write(t, filepath.Join(root, "new.txt"), "n\n")
	if s, _ = Summarize(root); len(s.Changed) != 2 {
		t.Errorf("changed = %v, want a.txt and new.txt", s.Changed)
	}
	if s, _ = Summarize(t.TempDir()); s.Repo {
		t.Error("a plain folder is no repository")
	}
}

func TestUpstream(t *testing.T) {
	root := repo(t)
	if s, err := Upstream(root); err != nil || !s.Repo || s.Branch != "main" || s.Ahead != 0 || s.Behind != 0 {
		t.Fatalf("no upstream: %+v, %v", s, err)
	}
	bare := filepath.Join(t.TempDir(), "origin.git")
	// "main": with init.defaultBranch=master the clone would sit on an unborn master and its push would fail.
	gitIn(t, t.TempDir(), "init", "-q", "-b", "main", "--bare", bare)
	gitIn(t, root, "remote", "add", "origin", bare)
	gitIn(t, root, "push", "-q", "-u", "origin", "main")
	write(t, filepath.Join(root, "a.txt"), "ahead\n")
	gitIn(t, root, "commit", "-q", "-am", "one")
	if s, _ := Upstream(root); s.Ahead != 1 || s.Behind != 0 {
		t.Errorf("after a local commit: %+v, want 1 ahead", s)
	}
	// A second clone pushes a commit: the branch is behind once the fetch brings the ref in.
	other := filepath.Join(t.TempDir(), "other")
	gitIn(t, t.TempDir(), "clone", "-q", bare, other)
	gitIn(t, other, "config", "user.name", "t")
	gitIn(t, other, "config", "user.email", "t@t")
	gitIn(t, other, "push", "-q")
	write(t, filepath.Join(other, "a.txt"), "behind\n")
	gitIn(t, other, "commit", "-q", "-am", "two")
	gitIn(t, other, "push", "-q")
	gitIn(t, root, "fetch", "-q")
	if s, _ := Upstream(root); s.Ahead != 1 || s.Behind != 1 {
		t.Errorf("after a fetch: %+v, want 1 ahead and 1 behind", s)
	}
	// A dirty working tree and an untracked file do not move the distance and stay out of Changed.
	write(t, filepath.Join(root, "a.txt"), "dirty\n")
	write(t, filepath.Join(root, "new.txt"), "new\n")
	if s, _ := Upstream(root); s.Ahead != 1 || s.Behind != 1 || len(s.Changed) != 0 {
		t.Errorf("with a dirty tree: %+v, want 1 ahead, 1 behind and no changed paths", s)
	}
	if s, err := Upstream(t.TempDir()); s.Repo || err != nil {
		t.Errorf("a plain folder: %+v, %v; want no repository and no error", s, err)
	}
}

// A fetch in the terminal writes FETCH_HEAD and no worktree file, so Watch must look at that file too.
func TestWatchSeesAFetch(t *testing.T) {
	root := repo(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	seen := make(chan struct{}, 4)
	go Watch(ctx, root, func() { seen <- struct{}{} })
	time.Sleep(2 * Poll) // let Watch stamp the files before the fetch
	write(t, filepath.Join(root, ".git", "FETCH_HEAD"), "abc123\t\tbranch 'main' of origin\n")
	select {
	case <-seen:
	case <-time.After(5 * time.Second):
		t.Fatal("a fetch in the terminal did not reach Watch")
	}
}

// A branch switch moves the watched upstream; a fetch of the new branch in a linked worktree must reach Watch.
func TestWatchFollowsUpstreamAfterBranchSwitch(t *testing.T) {
	origin := filepath.Join(t.TempDir(), "origin.git")
	gitIn(t, t.TempDir(), "init", "-q", "--bare", origin)
	gitIn(t, t.TempDir(), "--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/main")
	seed := repo(t)
	gitIn(t, seed, "remote", "add", "origin", origin)
	gitIn(t, seed, "push", "-q", "-u", "origin", "main")
	gitIn(t, seed, "checkout", "-q", "-b", "feature")
	write(t, filepath.Join(seed, "a.txt"), "feature\n")
	gitIn(t, seed, "commit", "-q", "-am", "feature")
	gitIn(t, seed, "push", "-q", "-u", "origin", "feature")
	gitIn(t, seed, "checkout", "-q", "main")

	root := filepath.Join(t.TempDir(), "clone")
	if out, err := exec.Command("git", "clone", "-q", origin, root).CombinedOutput(); err != nil {
		t.Fatalf("git clone: %v\n%s", err, out)
	}
	linked := filepath.Join(t.TempDir(), "linked")
	gitIn(t, root, "worktree", "add", "-q", "--detach", linked)

	seen := make(chan struct{}, 4)
	go Watch(t.Context(), root, func() {
		select {
		case seen <- struct{}{}:
		default:
		}
	})
	time.Sleep(2 * Poll) // let Watch stamp the files while main is checked out
	if out, err := exec.Command("git", "-C", root, "checkout", "-q", "feature").CombinedOutput(); err != nil {
		t.Fatalf("git checkout: %v\n%s", err, out)
	}
	select {
	case <-seen:
	case <-time.After(3 * Poll):
		t.Fatal("the branch switch did not reach Watch")
	}
	// HEAD and the config change together; let those callbacks settle before the fetch.
	time.Sleep(2 * Poll)
drain:
	for {
		select {
		case <-seen:
		default:
			break drain
		}
	}

	gitIn(t, seed, "checkout", "-q", "feature")
	write(t, filepath.Join(seed, "a.txt"), "feature two\n")
	gitIn(t, seed, "commit", "-q", "-am", "feature two")
	gitIn(t, seed, "push", "-q", "origin", "feature")
	gitIn(t, linked, "fetch", "-q", "origin")
	select {
	case <-seen:
	case <-time.After(5 * time.Second):
		t.Fatal("a fetch of the new upstream did not reach Watch")
	}
}

// A fetch in another worktree updates the shared upstream ref but not this worktree's FETCH_HEAD or packed-refs.
func TestWatchSeesUpstreamRefChangeInLinkedWorktree(t *testing.T) {
	origin := filepath.Join(t.TempDir(), "origin.git")
	gitIn(t, t.TempDir(), "init", "-q", "--bare", origin)
	// The clone reads this repository's HEAD; without the branch it points at, the clone has no HEAD to detach from.
	gitIn(t, t.TempDir(), "--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/main")
	seed := repo(t)
	gitIn(t, seed, "remote", "add", "origin", origin)
	gitIn(t, seed, "push", "-q", "-u", "origin", "main")
	root := filepath.Join(t.TempDir(), "clone")
	if out, err := exec.Command("git", "clone", "-q", origin, root).CombinedOutput(); err != nil {
		t.Fatalf("git clone: %v\n%s", err, out)
	}
	linked := filepath.Join(t.TempDir(), "linked")
	gitIn(t, root, "worktree", "add", "-q", "--detach", linked)
	seen := make(chan struct{}, 4)
	go Watch(t.Context(), root, func() { seen <- struct{}{} })
	time.Sleep(2 * Poll) // let Watch stamp the files before the fetch
	write(t, filepath.Join(seed, "a.txt"), "moved\n")
	gitIn(t, seed, "commit", "-q", "-am", "moved")
	gitIn(t, seed, "push", "-q", "origin", "main")
	gitIn(t, linked, "fetch", "-q", "origin")
	select {
	case <-seen:
	case <-time.After(5 * time.Second):
		t.Fatal("a fetch in a linked worktree did not reach Watch")
	}
}

func TestParseHeader(t *testing.T) {
	for in, want := range map[string][3]any{
		"main":                                 {"main", 0, 0},
		"dev...origin/dev [ahead 2, behind 1]": {"dev", 2, 1},
		"dev...origin/dev [behind 3]":          {"dev", 0, 3},
		"No commits yet on main":               {"main", 0, 0},
		"HEAD (no branch)":                     {"", 0, 0},
	} {
		b, a, bh := parseHeader(in)
		if b != want[0] || a != want[1] || bh != want[2] {
			t.Errorf("parseHeader(%q) = %q %d %d, want %v", in, b, a, bh, want)
		}
	}
}

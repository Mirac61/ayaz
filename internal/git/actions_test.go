package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestActions(t *testing.T) {
	root := repo(t)

	// Initially clean
	st, err := StatusDetailed(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(st) != 0 {
		t.Fatalf("expected clean repo, got %v", st)
	}

	// 1. Modify a file and create an untracked file
	write(t, filepath.Join(root, "a.txt"), "modified\n")
	write(t, filepath.Join(root, "new.txt"), "fresh\n")

	st, err = StatusDetailed(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(st) != 2 {
		t.Fatalf("expected 2 files, got %d", len(st))
	}

	// Check a.txt is modified and unstaged
	var aStatus, newStatus *FileStatus
	for i := range st {
		if st[i].Path == "a.txt" {
			aStatus = &st[i]
		} else if st[i].Path == "new.txt" {
			newStatus = &st[i]
		}
	}
	if aStatus == nil || aStatus.Staged || !aStatus.Unstaged || aStatus.Status != "M" {
		t.Errorf("unexpected a.txt status: %+v", aStatus)
	}
	if newStatus == nil || newStatus.Staged || !newStatus.Unstaged || newStatus.Status != "?" {
		t.Errorf("unexpected new.txt status: %+v", newStatus)
	}
	// The sidebar's +/− counts: a.txt replaced one line with one, new.txt is one untracked line.
	if aStatus.UnstagedAdditions != 1 || aStatus.UnstagedDeletions != 1 {
		t.Errorf("a.txt lines = +%d −%d, want +1 −1", aStatus.UnstagedAdditions, aStatus.UnstagedDeletions)
	}
	if newStatus.UnstagedAdditions != 1 || newStatus.UnstagedDeletions != 0 {
		t.Errorf("new.txt lines = +%d −%d, want +1 −0", newStatus.UnstagedAdditions, newStatus.UnstagedDeletions)
	}

	// 2. Stage a.txt
	if err := StageFile(root, "a.txt"); err != nil {
		t.Fatalf("StageFile a.txt: %v", err)
	}
	st, _ = StatusDetailed(root)
	for i := range st {
		if st[i].Path == "a.txt" {
			aStatus = &st[i]
		}
	}
	if !aStatus.Staged || aStatus.Unstaged {
		t.Errorf("after stage, a.txt should be staged only: %+v", aStatus)
	}
	if aStatus.StagedAdditions != 1 || aStatus.StagedDeletions != 1 {
		t.Errorf("staged a.txt lines = +%d −%d, want +1 −1", aStatus.StagedAdditions, aStatus.StagedDeletions)
	}

	// 3. Unstage a.txt
	if err := UnstageFile(root, "a.txt"); err != nil {
		t.Fatalf("UnstageFile a.txt: %v", err)
	}
	st, _ = StatusDetailed(root)
	for i := range st {
		if st[i].Path == "a.txt" {
			aStatus = &st[i]
		}
	}
	if aStatus.Staged || !aStatus.Unstaged {
		t.Errorf("after unstage, a.txt should be unstaged: %+v", aStatus)
	}

	// 4. StageAll
	if err := StageAll(root); err != nil {
		t.Fatalf("StageAll: %v", err)
	}
	st, _ = StatusDetailed(root)
	for _, s := range st {
		if !s.Staged || s.Unstaged {
			t.Errorf("all files should be staged: %+v", s)
		}
	}

	// 5. UnstageAll
	if err := UnstageAll(root); err != nil {
		t.Fatalf("UnstageAll: %v", err)
	}
	st, _ = StatusDetailed(root)
	for _, s := range st {
		if s.Staged || !s.Unstaged {
			t.Errorf("all files should be unstaged: %+v", s)
		}
	}

	// 6. DiscardFile on untracked new.txt (should delete it)
	if err := DiscardFile(root, "new.txt"); err != nil {
		t.Fatalf("DiscardFile new.txt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "new.txt")); !os.IsNotExist(err) {
		t.Errorf("new.txt should have been deleted")
	}

	// 7. DiscardFile on modified a.txt (should revert to "a\n")
	if err := DiscardFile(root, "a.txt"); err != nil {
		t.Fatalf("DiscardFile a.txt: %v", err)
	}
	content, _ := os.ReadFile(filepath.Join(root, "a.txt"))
	if string(content) != "a\n" {
		t.Errorf("a.txt not reverted, got %q", string(content))
	}

	// 8. Delete a tracked file and test StatusDetailed detects "D"
	if err := os.Remove(filepath.Join(root, "a.txt")); err != nil {
		t.Fatal(err)
	}
	st, _ = StatusDetailed(root)
	if len(st) != 1 || st[0].Path != "a.txt" || st[0].Status != "D" {
		t.Errorf("expected deleted a.txt with D status, got: %+v", st)
	}
	if st[0].UnstagedDeletions != 1 || st[0].UnstagedAdditions != 0 {
		t.Errorf("deleted a.txt lines = +%d −%d, want +0 −1", st[0].UnstagedAdditions, st[0].UnstagedDeletions)
	}

	// Discard on deleted file restores it
	if err := DiscardFile(root, "a.txt"); err != nil {
		t.Fatalf("DiscardFile deleted a.txt: %v", err)
	}
	content, _ = os.ReadFile(filepath.Join(root, "a.txt"))
	if string(content) != "a\n" {
		t.Errorf("a.txt not restored, got %q", string(content))
	}

	// 9. Commit
	write(t, filepath.Join(root, "c.txt"), "hello commit\n")
	if err := StageFile(root, "c.txt"); err != nil {
		t.Fatalf("StageFile c.txt: %v", err)
	}
	if err := Commit(root, "test commit message"); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	st, _ = StatusDetailed(root)
	if len(st) != 0 {
		t.Errorf("expected clean repo after commit, got %+v", st)
	}
	// Empty message should fail
	if err := Commit(root, "   "); err == nil {
		t.Errorf("expected error for empty commit message")
	}
}

// The error a failed git command produces names git's reason: that text is what the UI shows.
func TestActionsNameGitsReason(t *testing.T) {
	t.Setenv("LC_ALL", "C") // the assertions read git's English messages
	t.Setenv("LANGUAGE", "C")
	root := repo(t)
	want := func(name string, err error, reason string) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), reason) {
			t.Errorf("%s = %v, want it to mention %q", name, err, reason)
		}
	}
	want("Commit", Commit(root, "nothing staged"), "nothing to commit")
	want("Push", Push(root), "No configured push destination")
	want("Pull", Pull(root), "no tracking information")
	want("Rebase", Rebase(root), "no tracking information")
	want("StageFile", StageFile(root, "missing.txt"), "did not match any files")
	want("DiscardFile", DiscardFile(root, "missing.txt"), "did not match any file")
	want("StageAll", StageAll(t.TempDir()), "not a git repository")
	want("UnstageAll", UnstageAll(t.TempDir()), "not a git repository")
	// A remote that isn't there: pull and rebase would now fail on the fetch, so this comes last.
	gitIn(t, root, "remote", "add", "origin", filepath.Join(t.TempDir(), "missing.git"))
	want("Fetch", Fetch(root), "does not appear to be a git repository")
}

func TestBranchesAndCheckout(t *testing.T) {
	root := repo(t)
	gitIn(t, root, "branch", "feat/x")
	bs, err := Branches(root)
	if err != nil || len(bs) != 2 {
		t.Fatalf("Branches = %v, %v; want main and feat/x", bs, err)
	}
	if err := Checkout(root, "feat/x"); err != nil {
		t.Fatal(err)
	}
	if b, _ := Branch(root); b != "feat/x" {
		t.Errorf("Branch = %q after Checkout, want feat/x", b)
	}
	// a remote-only branch comes after the local ones and is checked out as a new local branch
	gitIn(t, root, "branch", "rem")
	gitIn(t, root, "remote", "add", "origin", root)
	gitIn(t, root, "fetch", "-q", "origin")
	gitIn(t, root, "branch", "-q", "-D", "rem")
	bs, _ = Branches(root)
	if len(bs) != 3 || bs[2] != "origin/rem" {
		t.Fatalf("Branches = %v; want origin/rem last and no origin/main", bs)
	}
	if err := Checkout(root, "origin/rem"); err != nil {
		t.Fatal(err)
	}
	if b, _ := Branch(root); b != "rem" {
		t.Errorf("Branch = %q, want rem", b)
	}
	if err := CreateBranch(root, "new/one"); err != nil {
		t.Fatal(err)
	}
	if b, _ := Branch(root); b != "new/one" {
		t.Errorf("Branch = %q after CreateBranch, want new/one", b)
	}
	if err := CreateBranch(root, "-x"); err == nil {
		t.Error("CreateBranch of an invalid name should fail")
	}
	if err := Checkout(root, "--detach"); err == nil {
		t.Error("Checkout of a name that is no branch should fail")
	}

	// Unborn repo returns a non-nil empty slice; a non-git dir returns an error.
	empty := t.TempDir()
	gitIn(t, empty, "init")
	bs, err = Branches(empty)
	if err != nil || bs == nil || len(bs) != 0 {
		t.Errorf("Branches(unborn) = %#v, %v; want non-nil empty slice", bs, err)
	}
	if _, err := Branches(t.TempDir()); err == nil {
		t.Error("Branches(non-git) should fail")
	}
}

func TestAddedLinesEdgeCases(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, data []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, data, 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	if got := addedLines(write("empty.txt", nil)); got != 0 {
		t.Errorf("empty = %d, want 0", got)
	}
	if got := addedLines(write("bin.dat", []byte("a\nb\x00c\n"))); got != 0 {
		t.Errorf("binary = %d, want 0", got)
	}
	if got := addedLines(write("notrail.txt", []byte("a\nb"))); got != 2 {
		t.Errorf("no trailing newline = %d, want 2", got)
	}
	big := make([]byte, (1<<20)+1)
	if got := addedLines(write("big.txt", big)); got != 0 {
		t.Errorf(">1 MiB = %d, want 0", got)
	}
}

func TestBranchListMergedAndRemote(t *testing.T) {
	root := repo(t)
	// Branch "merged-one" is at main (already merged), "open-one" has an unmerged commit.
	gitIn(t, root, "branch", "merged-one")
	gitIn(t, root, "checkout", "-q", "-b", "open-one")
	if err := os.WriteFile(filepath.Join(root, "open.txt"), []byte("x\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	gitIn(t, root, "add", "open.txt")
	gitIn(t, root, "commit", "-q", "-m", "open commit")
	gitIn(t, root, "checkout", "-q", "main")

	list, err := BranchList(root)
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]BranchInfo{}
	for _, b := range list {
		byName[b.Name] = b
	}
	if !byName["merged-one"].Merged || byName["merged-one"].Remote {
		t.Errorf("merged-one = %+v, want Merged=true Remote=false", byName["merged-one"])
	}
	if byName["open-one"].Merged || byName["open-one"].Remote {
		t.Errorf("open-one = %+v, want Merged=false Remote=false", byName["open-one"])
	}
	if byName["main"].Merged {
		t.Errorf("main should never be marked Merged: %+v", byName["main"])
	}

	// DeleteBranch deletes a merged local branch, refuses an unmerged one or current branch.
	if err := DeleteBranch(root, "merged-one"); err != nil {
		t.Fatalf("DeleteBranch(merged-one) = %v", err)
	}
	if err := DeleteBranch(root, "open-one"); err == nil {
		t.Error("DeleteBranch(open-one) should fail for unmerged branch")
	}
	if err := DeleteBranch(root, "main"); err == nil {
		t.Error("DeleteBranch(main) should fail for current branch")
	}
}

// A workspace opened on a folder inside a repository: paths in git's answers start at the repository's top.
func TestDiscardFileInSubfolder(t *testing.T) {
	top := repo(t)
	sub := filepath.Join(top, "sub")
	write(t, filepath.Join(sub, "tracked.txt"), "one\n")
	gitIn(t, top, "add", "-A")
	gitIn(t, top, "commit", "-m", "sub")
	write(t, filepath.Join(sub, "tracked.txt"), "changed\n")
	write(t, filepath.Join(sub, "fresh.txt"), "new\n")
	write(t, filepath.Join(sub, "dir", "inner.txt"), "new\n")

	if err := DiscardFile(sub, "fresh.txt"); err != nil {
		t.Fatalf("DiscardFile untracked: %v", err)
	}
	if _, err := os.Stat(filepath.Join(sub, "fresh.txt")); !os.IsNotExist(err) {
		t.Error("the untracked file should be deleted")
	}
	if err := DiscardFile(sub, "tracked.txt"); err != nil {
		t.Fatalf("DiscardFile tracked: %v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(sub, "tracked.txt")); string(b) != "one\n" {
		t.Errorf("tracked.txt = %q, want it restored", b)
	}
	// A file named like an untracked one in another folder is not that file.
	write(t, filepath.Join(top, "fresh.txt"), "top\n")
	if untracked(sub, "fresh.txt") {
		t.Error("sub/fresh.txt does not exist; the one at the top must not count")
	}
	if !untracked(sub, "dir/inner.txt") {
		t.Error("dir/inner.txt is untracked")
	}
	if untracked(sub, "dir") {
		t.Error("a folder is not a single untracked file")
	}
	// Literal pathspecs: ":notes.txt" must not match "notes.txt", and rename sources must not spoof "?? ".
	write(t, filepath.Join(sub, "notes.txt"), "keep\n")
	gitIn(t, top, "add", "-A")
	gitIn(t, top, "commit", "-m", "notes")
	write(t, filepath.Join(sub, "notes.txt"), "dirty\n")
	write(t, filepath.Join(sub, ":notes.txt"), "colon\n")
	if err := DiscardFile(sub, ":notes.txt"); err != nil {
		t.Fatalf("DiscardFile :notes.txt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(sub, ":notes.txt")); !os.IsNotExist(err) {
		t.Error(":notes.txt should be deleted")
	}
	if b, _ := os.ReadFile(filepath.Join(sub, "notes.txt")); string(b) != "dirty\n" {
		t.Errorf("notes.txt was touched: %q", b)
	}
}

func TestShowPrefixIsCachedOnlyForRepositories(t *testing.T) {
	dir := t.TempDir()
	if _, ok, _ := showPrefix(dir); ok {
		t.Fatal("a plain folder is not a repository")
	}
	gitIn(t, dir, "init", "-q")
	if p, ok, err := showPrefix(dir); !ok || err != nil || p != "" {
		t.Fatalf("after git init: %q, %v, %v", p, ok, err)
	}
	top := repo(t)
	mid := filepath.Join(top, "a")
	nested := filepath.Join(mid, "b")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if p, ok, _ := showPrefix(nested); !ok || p != "a/b/" {
		t.Fatalf("prefix = %q, %v; want a/b/", p, ok)
	}
	if v, hit := prefixCache.Load(nested); !hit || v.(string) != "a/b/" {
		t.Fatalf("the prefix was not cached: %v, %v", v, hit)
	}
	// an intermediate folder becomes a repository: prefix drops from a/b/ to b/
	gitIn(t, mid, "init", "-q")
	if p, ok, _ := showPrefix(nested); !ok || p != "b/" {
		t.Fatalf("after git init in ancestor: %q, %v; want b/", p, ok)
	}
	// the folder itself becomes a repository: prefix becomes ""
	gitIn(t, nested, "init", "-q")
	if p, ok, _ := showPrefix(nested); !ok || p != "" {
		t.Fatalf("after git init in the folder: %q, %v; want the top", p, ok)
	}
}

package git

import (
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// commitFile writes name, commits it with msg and returns the new HEAD.
func commitFile(t *testing.T, root, name, text, msg string) string {
	t.Helper()
	write(t, filepath.Join(root, name), text)
	gitIn(t, root, "add", ".")
	gitIn(t, root, "commit", "-q", "-m", msg)
	out, err := exec.Command("git", "-C", root, "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(out))
}

func subjects(cs []LogCommit) []string {
	var s []string
	for _, c := range cs {
		s = append(s, c.Subject)
	}
	return s
}

func TestLogOrderLimitAndRefs(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "x", "1", "two")
	commitFile(t, root, "x", "2", "three")
	cs, err := Log(root, false, 0)
	if err != nil || !slices.Equal(subjects(cs), []string{"three", "two", "init"}) {
		t.Fatalf("Log = %v, %v", subjects(cs), err)
	}
	if !slices.Contains(cs[0].Refs, "main") || slices.Contains(cs[0].Refs, "HEAD") || len(cs[1].Refs) != 0 {
		t.Errorf("refs = %v / %v; want main only on the top commit", cs[0].Refs, cs[1].Refs)
	}
	if cs[0].Author != "t" || cs[0].Time <= 0 || len(cs[0].Hash) != 40 || cs[0].Short == "" {
		t.Errorf("fields = %+v", cs[0])
	}
	if len(cs[0].Parents) != 1 || cs[0].Parents[0] != cs[1].Hash {
		t.Errorf("parents = %v; want [%s]", cs[0].Parents, cs[1].Hash)
	}
	if cs[2].Parents == nil || len(cs[2].Parents) != 0 {
		t.Errorf("root parents = %#v; want empty, not nil", cs[2].Parents)
	}
	if cs, _ := Log(root, false, 2); len(cs) != 2 {
		t.Errorf("limit 2 gave %d commits", len(cs))
	}
}

func TestLogMergeHasTwoParents(t *testing.T) {
	root := repo(t)
	gitIn(t, root, "checkout", "-q", "-b", "side")
	side := commitFile(t, root, "s", "s", "side")
	gitIn(t, root, "checkout", "-q", "main")
	main := commitFile(t, root, "m", "m", "main")
	gitIn(t, root, "merge", "-q", "--no-ff", "-m", "merge", "side")
	cs, err := Log(root, false, 0)
	if err != nil || len(cs) != 4 || cs[0].Subject != "merge" {
		t.Fatalf("Log = %v, %v", subjects(cs), err)
	}
	if !slices.Equal(cs[0].Parents, []string{main, side}) {
		t.Errorf("merge parents = %v; want [%s %s]", cs[0].Parents, main, side)
	}
	// topo-order: a commit comes before all its parents
	pos := map[string]int{}
	for i, c := range cs {
		pos[c.Hash] = i
	}
	for i, c := range cs {
		for _, p := range c.Parents {
			if pos[p] <= i {
				t.Errorf("parent %s of %s listed before it", p, c.Hash)
			}
		}
	}
}

func TestLogUpstreamAndAllBranches(t *testing.T) {
	root := repo(t)
	remote := t.TempDir()
	gitIn(t, remote, "init", "-q", "--bare", "-b", "main")
	gitIn(t, root, "remote", "add", "origin", remote)
	gitIn(t, root, "push", "-q", "-u", "origin", "main")

	// a second clone pushes a commit; root fetches it, so its upstream is ahead of HEAD
	other := filepath.Join(t.TempDir(), "other")
	gitIn(t, root, "clone", "-q", remote, other)
	gitIn(t, other, "config", "user.name", "t")
	gitIn(t, other, "config", "user.email", "t@t")
	commitFile(t, other, "o", "o", "from remote")
	gitIn(t, other, "push", "-q", "origin", "main")
	gitIn(t, root, "fetch", "-q")

	// a local branch HEAD does not contain
	gitIn(t, root, "checkout", "-q", "-b", "foreign")
	commitFile(t, root, "f", "f", "foreign work")
	gitIn(t, root, "checkout", "-q", "main")

	cs, err := Log(root, false, 0)
	if err != nil || !slices.Equal(subjects(cs), []string{"from remote", "init"}) {
		t.Fatalf("without all = %v, %v; want upstream's commit but not foreign", subjects(cs), err)
	}
	if !slices.Contains(cs[0].Refs, "origin/main") {
		t.Errorf("refs = %v; want origin/main", cs[0].Refs)
	}
	cs, err = Log(root, true, 0)
	if err != nil || !slices.Contains(subjects(cs), "foreign work") || !slices.Contains(subjects(cs), "from remote") {
		t.Errorf("with all = %v, %v; want foreign and remote commits", subjects(cs), err)
	}
}

func TestLogWithoutRepoOrCommits(t *testing.T) {
	empty := t.TempDir()
	gitIn(t, empty, "init", "-q")
	for name, dir := range map[string]string{"no repo": t.TempDir(), "no commit": empty} {
		cs, err := Log(dir, false, 0)
		if err != nil || cs == nil || len(cs) != 0 {
			t.Errorf("%s: Log = %#v, %v; want empty slice, nil", name, cs, err)
		}
	}
}

func TestFiles(t *testing.T) {
	root := repo(t)
	cs, _ := Log(root, false, 0)
	got, err := Files(root, cs[0].Hash)
	if err != nil || len(got) != 2 || got[0] != (CommitFile{Status: "A", Path: "a.txt"}) {
		t.Fatalf("root commit files = %+v, %v", got, err)
	}

	write(t, filepath.Join(root, "a.txt"), "changed\n")
	write(t, filepath.Join(root, "orig.txt"), "some original text\nmore\n")
	gitIn(t, root, "rm", "-q", "sub/b.txt")
	h := commitFile(t, root, "new.txt", "n", "mix")
	got, _ = Files(root, h)
	want := []CommitFile{{"M", "a.txt", ""}, {"A", "new.txt", ""}, {"A", "orig.txt", ""}, {"D", "sub/b.txt", ""}}
	if !slices.Equal(got, want) {
		t.Errorf("files = %+v; want %+v", got, want)
	}

	gitIn(t, root, "mv", "orig.txt", "renamed.txt")
	gitIn(t, root, "commit", "-q", "-m", "rename")
	got, _ = Files(root, gitRev(t, root))
	if len(got) != 1 || got[0] != (CommitFile{"R", "renamed.txt", "orig.txt"}) {
		t.Errorf("rename files = %+v", got)
	}
}

func gitRev(t *testing.T, root string) string {
	t.Helper()
	out, err := exec.Command("git", "-C", root, "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(out))
}

func TestFilesMergeAgainstFirstParent(t *testing.T) {
	root := repo(t)
	gitIn(t, root, "checkout", "-q", "-b", "side")
	commitFile(t, root, "s", "s", "side")
	gitIn(t, root, "checkout", "-q", "main")
	commitFile(t, root, "m", "m", "main")
	gitIn(t, root, "merge", "-q", "--no-ff", "-m", "merge", "side")
	got, err := Files(root, gitRev(t, root))
	if err != nil || !slices.Equal(got, []CommitFile{{"A", "s", ""}}) {
		t.Errorf("merge files = %+v, %v; want only s (not m)", got, err)
	}
}

func TestFilesInSubfolderWorkspace(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "top.txt"), "t")
	h := commitFile(t, root, "sub/c.txt", "c", "both")
	got, err := Files(filepath.Join(root, "sub"), h)
	if err != nil || !slices.Equal(got, []CommitFile{{"A", "c.txt", ""}}) {
		t.Errorf("sub files = %+v, %v; want c.txt relative to sub", got, err)
	}
}

func TestFileAt(t *testing.T) {
	root := repo(t)
	v1 := gitRev(t, root)
	v2 := commitFile(t, root, "a.txt", "a2\n", "v2")
	commitFile(t, root, "new.txt", "n", "v3")
	if s, ok, err := FileAt(root, "a.txt", v1); s != "a\n" || !ok || err != nil {
		t.Errorf("a.txt@v1 = %q, %v, %v", s, ok, err)
	}
	if s, ok, err := FileAt(root, "a.txt", v2); s != "a2\n" || !ok || err != nil {
		t.Errorf("a.txt@v2 = %q, %v, %v", s, ok, err)
	}
	if s, ok, err := FileAt(root, "new.txt", v2); s != "" || ok || err != nil {
		t.Errorf("new.txt@v2 = %q, %v, %v; want not ok, no error", s, ok, err)
	}
	if s, ok, err := FileAt(filepath.Join(root, "sub"), "b.txt", v1); s != "b\n" || !ok || err != nil {
		t.Errorf("sub b.txt@v1 = %q, %v, %v", s, ok, err)
	}
	// the root commit has no parent: "no such file", not an error
	if _, ok, err := FileAt(root, "a.txt", v1+"^"); ok || err != nil {
		t.Errorf("a.txt@root^ ok=%v err=%v; want not ok, no error", ok, err)
	}
	if s, ok, _ := FileAt(root, "a.txt", v2+"^"); s != "a\n" || !ok {
		t.Errorf("a.txt@v2^ = %q, %v", s, ok)
	}
}

func TestInvalidRevisionsAreRejectedBeforeGit(t *testing.T) {
	// a directory that does not exist: any git call would fail differently than the validation
	dir := filepath.Join(t.TempDir(), "none")
	for _, rev := range []string{"--output=x", "-n1", "HEAD", "abc;rm", "", strings.Repeat("a", 65), "abc", "ABCD1234", "abcd^^", "abcd~"} {
		if _, err := Files(dir, rev); err == nil || !strings.Contains(err.Error(), "invalid revision") {
			t.Errorf("Files(%q) err = %v", rev, err)
		}
		if _, ok, err := FileAt(dir, "a", rev); ok || err == nil || !strings.Contains(err.Error(), "invalid revision") {
			t.Errorf("FileAt(%q) ok=%v err=%v", rev, ok, err)
		}
	}
	for _, rev := range []string{"abcd", "640bb9a6d0e4d5092cf135b31f22d9482a9df7dc", "abcd^", "abcd~12"} {
		if err := checkRev(rev); err != nil {
			t.Errorf("checkRev(%q) = %v", rev, err)
		}
	}
}

func TestLogKeepsControlCharsAndUTF8(t *testing.T) {
	root := repo(t)
	gitIn(t, root, "config", "i18n.logOutputEncoding", "ISO-8859-1")
	commitFile(t, root, "x", "1", "café \x1f unit \x1e record")
	cs, err := Log(root, false, 0)
	if err != nil || !slices.Equal(subjects(cs), []string{"café \x1f unit \x1e record", "init"}) {
		t.Fatalf("Log = %q, %v", subjects(cs), err)
	}
	if len(cs[0].Parents) != 1 || cs[0].Parents[0] != cs[1].Hash {
		t.Errorf("parents = %v", cs[0].Parents)
	}
}

func TestFileLogFollowsRenameAndSkipsOthers(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "a.txt", "one\ntwo\nthree\nfour\n", "add a")
	commitFile(t, root, "other.txt", "x", "other")
	gitIn(t, root, "mv", "a.txt", "b.txt")
	gitIn(t, root, "commit", "-q", "-m", "rename")
	commitFile(t, root, "b.txt", "one\ntwo\nthree\nfour\nfive\n", "edit b")
	cs, err := FileLog(root, "b.txt", 0)
	// --follow may also pick the fixture's "init" file as a rename source, so only the head of the list is fixed.
	if got := subjects(cs); err != nil || len(got) < 3 || !slices.Equal(got[:3], []string{"edit b", "rename", "add a"}) || slices.Contains(got, "other") {
		t.Fatalf("FileLog = %v, %v", got, err)
	}
	if cs, _ := FileLog(root, "b.txt", 1); len(cs) != 1 {
		t.Errorf("limit 1 gave %d commits", len(cs))
	}
}

func TestFileLogUnknownFileAndNoRepo(t *testing.T) {
	root := repo(t)
	if cs, err := FileLog(root, "nope.txt", 0); err != nil || cs == nil || len(cs) != 0 {
		t.Errorf("unknown file = %#v, %v; want empty", cs, err)
	}
	if cs, err := FileLog(t.TempDir(), "a", 0); err != nil || cs == nil || len(cs) != 0 {
		t.Errorf("no repo = %#v, %v; want empty", cs, err)
	}
}

func TestLineLog(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "f", "a1\n\n\n\n\nb1\n", "add")
	commitFile(t, root, "f", "a2\n\n\n\n\nb1\n", "change a")
	commitFile(t, root, "f", "a2\n\n\n\n\nb2\n", "change b")
	commitFile(t, root, "f", "a3\n\n\n\n\nb2\n", "change a again")
	cs, err := LineLog(root, "f", 1, 1, 0)
	if err != nil || !slices.Equal(subjects(cs), []string{"change a again", "change a", "add"}) {
		t.Fatalf("LineLog = %v, %v", subjects(cs), err)
	}
	if cs, _ := LineLog(root, "f", 1, 1, 1); len(cs) != 1 {
		t.Errorf("limit 1 gave %d commits", len(cs))
	}
	// a workspace that is a subfolder of the repository
	write(t, filepath.Join(root, "sub", "g"), "x\n")
	commitFile(t, root, "h", "h", "sub file")
	if cs, err := LineLog(filepath.Join(root, "sub"), "g", 1, 1, 0); err != nil || !slices.Equal(subjects(cs), []string{"sub file"}) {
		t.Errorf("subfolder = %v, %v", subjects(cs), err)
	}
	for _, r := range [][2]int{{0, 1}, {2, 1}, {50, 60}} {
		if _, err := LineLog(root, "f", r[0], r[1], 0); err == nil {
			t.Errorf("range %v succeeded", r)
		}
	}
	if _, err := LineLog(root, "nope", 1, 1, 0); err == nil {
		t.Error("a file git does not know succeeded")
	}
}

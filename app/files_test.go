package app

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/Mirac61/ayaz/internal/workspace"
)

// The file methods are thin glue over the workspace; this walks one workspace through create, write, read, copy and rename.
func TestFileMethodsRoundTrip(t *testing.T) {
	t.Setenv("AYAZ_CACHE_DIR", t.TempDir()) // WriteText keeps local history in the cache
	root := t.TempDir()
	// Find builds the index from git; the workspace is its own repo so the listing does not depend on
	// whether the temp dir happens to sit inside a repo.
	gitInit(t, root)
	s := NewWorkspaceService(nil)
	w, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	ws := w.ID

	if err := s.Create(ws, "dir", true); err != nil {
		t.Fatalf("Create dir: %v", err)
	}
	if err := s.Create(ws, "dir/a.txt", false); err != nil {
		t.Fatalf("Create file: %v", err)
	}
	if err := s.Create(ws, "dir/a.txt", false); err == nil {
		t.Error("Create over an existing file should fail")
	}
	if err := s.WriteNew(ws, "dir/pic.bin", []byte{1, 2, 3}); err != nil {
		t.Fatalf("WriteNew: %v", err)
	}
	if err := s.WriteNew(ws, "dir/pic.bin", []byte{9}); err == nil {
		t.Error("WriteNew over an existing file should fail")
	}

	entries, err := s.List(ws, "dir")
	if err != nil || len(entries) != 2 {
		t.Fatalf("List = %+v, %v; want a.txt and pic.bin", entries, err)
	}

	cur, err := s.ReadText(ws, "dir/a.txt")
	if err != nil {
		t.Fatal(err)
	}
	mtime, err := s.WriteText(ws, "dir/a.txt", "hello\n", cur.Mtime)
	if err != nil || mtime == 0 {
		t.Fatalf("WriteText = %d, %v", mtime, err)
	}
	f, err := s.ReadText(ws, "dir/a.txt")
	if err != nil || f.Content != "hello\n" {
		t.Fatalf("ReadText = %+v, %v", f, err)
	}
	if _, err := s.WriteText(ws, "dir/a.txt", "newer\n", mtime-1000); !errors.Is(err, workspace.ErrConflict) {
		t.Errorf("WriteText with a stale mtime = %v, want ErrConflict", err)
	}
	if f, _ := s.ReadText(ws, "dir/a.txt"); f.Content != "hello\n" {
		t.Errorf("a refused write changed the file: %q", f.Content)
	}

	p, err := s.Preview(ws, "dir/a.txt", 3)
	if err != nil || p.Text != "hel" || !p.More {
		t.Fatalf("Preview = %+v, %v; want the first 3 bytes and More", p, err)
	}

	if err := s.Copy(ws, "dir/a.txt", "dir/b.txt"); err != nil {
		t.Fatalf("Copy: %v", err)
	}
	if err := s.Rename(ws, "dir/b.txt", "dir/c.txt"); err != nil {
		t.Fatalf("Rename: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "dir", "b.txt")); !os.IsNotExist(err) {
		t.Errorf("b.txt should be gone after the rename, stat err = %v", err)
	}
	if c, err := s.ReadText(ws, "dir/c.txt"); err != nil || c.Content != "hello\n" {
		t.Fatalf("copy = %+v, %v", c, err)
	}

	got, err := s.Find(ws, "c.txt", 5, false)
	if err != nil || len(got) == 0 || got[0].Path != "dir/c.txt" {
		t.Fatalf("Find = %+v, %v; want dir/c.txt first", got, err)
	}
}

// An absolute path is only read inside the library roots, never anywhere else on disk.
func TestReadTextRefusesAbsolutePathOutsideLibraries(t *testing.T) {
	s := NewWorkspaceService(nil)
	w, err := s.reg.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(secret, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if f, err := s.ReadText(w.ID, secret); !errors.Is(err, workspace.ErrOutside) {
		t.Errorf("ReadText(%q) = %+v, %v; want ErrOutside", secret, f, err)
	}
}

func TestRank(t *testing.T) {
	s := NewWorkspaceService(nil)
	got := s.Rank([]string{"main.go", "readme.md", "util.go"}, "read", 5)
	if len(got) == 0 || got[0].Path != "readme.md" {
		t.Errorf("Rank = %+v, want readme.md first", got)
	}
}

func TestProjectRoot(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "repo", ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "repo", "pkg", "deep"), 0o755); err != nil {
		t.Fatal(err)
	}
	repo := filepath.Join(root, "repo")
	if got := projectRoot(filepath.Join(repo, "pkg", "deep", "x.go")); got != repo {
		t.Errorf("inside a repo: projectRoot = %q, want %q", got, repo)
	}
	// No .git anywhere above: the file's own folder. The temp dir may sit inside a repo (TMPDIR on some CI),
	// so the fallback is only checked when no ancestor holds a .git.
	loose := filepath.Join(t.TempDir(), "notes", "a.txt")
	if !hasGitAbove(filepath.Dir(loose)) {
		if got := projectRoot(loose); got != filepath.Dir(loose) {
			t.Errorf("outside a repo: projectRoot = %q, want %q", got, filepath.Dir(loose))
		}
	} else {
		t.Log("temp dir sits inside a repo; projectRoot fallback not checked")
	}
}

// hasGitAbove reports whether dir or one of its parents holds a .git.
func hasGitAbove(dir string) bool {
	for d := dir; ; d = filepath.Dir(d) {
		if _, err := os.Stat(filepath.Join(d, ".git")); err == nil {
			return true
		}
		if d == filepath.Dir(d) {
			return false
		}
	}
}

// gitInit makes root a git repository of its own, so that git ls-files lists the test's files
// and not those of a repo the temp dir might sit in.
func gitInit(t *testing.T, root string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Log("no git; Find falls back to a directory walk")
		return
	}
	if out, err := exec.Command("git", "init", "-q", root).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v\n%s", err, out)
	}
}

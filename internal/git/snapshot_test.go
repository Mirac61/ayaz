package git

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func gitOut(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func TestSnapshotThenChangedSince(t *testing.T) {
	root := repo(t)
	snap, err := Snapshot(root)
	if err != nil || snap == "" {
		t.Fatalf("Snapshot = %q, %v", snap, err)
	}
	if got, _ := ChangedSince(root, snap); len(got) != 0 {
		t.Fatalf("nothing changed, got %v", got)
	}
	write(t, filepath.Join(root, "a.txt"), "changed\n")
	write(t, filepath.Join(root, "new.txt"), "new\n")
	if err := os.Remove(filepath.Join(root, "sub", "b.txt")); err != nil {
		t.Fatal(err)
	}
	got, err := ChangedSince(root, snap)
	if err != nil {
		t.Fatal(err)
	}
	want := []Change{{"a.txt", "M"}, {"new.txt", "A"}, {"sub/b.txt", "D"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ChangedSince = %v, want %v", got, want)
	}
}

func TestSnapshotLeavesIndexAndStashAlone(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "edited\n")
	write(t, filepath.Join(root, "new.txt"), "new\n")
	before := gitOut(t, root, "status", "--porcelain=v1")
	if _, err := Snapshot(root); err != nil {
		t.Fatal(err)
	}
	if after := gitOut(t, root, "status", "--porcelain=v1"); after != before {
		t.Errorf("status changed: %q -> %q", before, after)
	}
	if list := gitOut(t, root, "stash", "list"); strings.TrimSpace(list) != "" {
		t.Errorf("stash list not empty: %q", list)
	}
}

func TestRestoreFile(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, "a.txt"), "before\n")
	snap, _ := Snapshot(root)
	write(t, filepath.Join(root, "a.txt"), "after\n")
	write(t, filepath.Join(root, "new.txt"), "new\n")
	os.Remove(filepath.Join(root, "sub", "b.txt"))
	for _, rel := range []string{"a.txt", "new.txt", "sub/b.txt"} {
		if err := RestoreFile(root, snap, rel); err != nil {
			t.Fatalf("RestoreFile %s: %v", rel, err)
		}
	}
	if b, _ := os.ReadFile(filepath.Join(root, "a.txt")); string(b) != "before\n" {
		t.Errorf("a.txt = %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "sub", "b.txt")); string(b) != "b\n" {
		t.Errorf("sub/b.txt = %q, want it back", b)
	}
	if _, err := os.Stat(filepath.Join(root, "new.txt")); !os.IsNotExist(err) {
		t.Errorf("new.txt should be gone, stat err = %v", err)
	}
}

func TestSnapshotOutsideARepository(t *testing.T) {
	if s, err := Snapshot(t.TempDir()); s != "" || err != nil {
		t.Errorf("Snapshot = %q, %v; want empty and no error", s, err)
	}
}

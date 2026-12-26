package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSubDirs(t *testing.T) {
	root := t.TempDir()
	a := filepath.Join(root, "alpha")
	b := filepath.Join(root, "beta")
	if err := os.Mkdir(a, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(b, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "file.txt"), []byte("hi"), 0o600); err != nil {
		t.Fatal(err)
	}
	s := NewWorkspaceService(nil)
	got, err := s.SubDirs(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != a || got[1] != b {
		t.Fatalf("SubDirs = %v, want [%s %s]", got, a, b)
	}
	if _, err := s.SubDirs("relative"); err == nil {
		t.Fatal("expected error for relative path")
	}
	// Empty HOME must not silently resolve ~/foo to /foo.
	t.Setenv("HOME", "")
	if _, err := s.SubDirs("~/foo"); err == nil {
		t.Fatal("expected error for ~ when HOME is empty")
	}
}

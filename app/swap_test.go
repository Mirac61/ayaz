package app

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestSwapWriteReadRemove(t *testing.T) {
	t.Setenv("AYAZ_CACHE_DIR", t.TempDir())
	if got, err := readSwaps("/p"); err != nil || len(got) != 0 {
		t.Fatalf("no swaps yet: %v, %v", got, err)
	}
	if err := writeSwap("/p", "a/deep/main.go", "package a\n"); err != nil {
		t.Fatal(err)
	}
	if err := writeSwap("/p", "a/deep/main.go", "package b\n"); err != nil { // replaces
		t.Fatal(err)
	}
	if err := writeSwap("/other", "x.go", "other folder\n"); err != nil {
		t.Fatal(err)
	}
	got, err := readSwaps("/p")
	if err != nil || len(got) != 1 || got[0] != (Swap{Path: "a/deep/main.go", Text: "package b\n"}) {
		t.Fatalf("readSwaps = %v, %v", got, err)
	}
}

func TestReadSwapsSkipsBrokenFiles(t *testing.T) {
	t.Setenv("AYAZ_CACHE_DIR", t.TempDir())
	if err := writeSwap("/p", "ok.txt", "fine"); err != nil {
		t.Fatal(err)
	}
	dir, _ := swapDir("/p")
	if err := os.WriteFile(filepath.Join(dir, "broken.json"), []byte("{half"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := readSwaps("/p"); err != nil || len(got) != 1 || got[0].Path != "ok.txt" {
		t.Fatalf("readSwaps = %v, %v", got, err)
	}
}

func TestWriteAtomicRemovesTemporaryFileWhenRenameFails(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := writeAtomic(target, []byte("replacement")); err == nil {
		t.Fatal("writeAtomic to a directory = nil; want rename error")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "target" {
		t.Fatalf("entries after failed rename = %v; want only target and no temp file", entries)
	}
}

// Two windows on one folder: neither writes over, or removes, what the other typed.
func TestSwapsOfTwoWorkspaces(t *testing.T) {
	t.Setenv("AYAZ_CACHE_DIR", t.TempDir())
	root := t.TempDir()
	s := NewWorkspaceService(nil)
	a, errA := s.Open(context.Background(), root)
	b, errB := s.Open(context.Background(), root)
	if errA != nil || errB != nil {
		t.Fatal(errA, errB)
	}
	texts := func() []string {
		got, err := s.Swaps(a.ID)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, sw := range got {
			out = append(out, sw.Text)
		}
		slices.Sort(out)
		return out
	}
	check := func(err error, want ...string) {
		t.Helper()
		if got := texts(); err != nil || !slices.Equal(got, want) {
			t.Fatalf("swaps = %v, %v; want %v", got, err, want)
		}
	}
	check(s.SwapWrite(a.ID, "x.txt", "from a"), "from a")
	check(s.SwapWrite(b.ID, "x.txt", "from b"), "from a", "from b")
	check(s.SwapWrite(a.ID, "x.txt", "more a"), "from b", "more a")
	check(s.SwapRemove(a.ID, "x.txt"), "from b")
	check(s.SwapRemove(a.ID, "x.txt"), "from b")
	check(s.SwapDiscard(a.ID, "x.txt", "from b"))
}

// Window b is shown nothing window a still writes, even when both hold the same text.
func TestSwapOfAnOpenWindowStaysItsOwn(t *testing.T) {
	t.Setenv("AYAZ_CACHE_DIR", t.TempDir())
	root := t.TempDir()
	s := NewWorkspaceService(nil)
	a, errA := s.Open(context.Background(), root)
	b, errB := s.Open(context.Background(), root)
	if errA != nil || errB != nil {
		t.Fatal(errA, errB)
	}
	s.windows[1], s.windows[2] = a.ID, b.ID
	count := func(ws string, want int, err error) {
		t.Helper()
		got, listErr := s.Swaps(ws)
		if err != nil || listErr != nil || len(got) != want {
			t.Fatalf("swaps = %v, %v, %v; want %d", got, err, listErr, want)
		}
	}
	count(a.ID, 1, s.SwapWrite(a.ID, "x.txt", "same"))
	count(b.ID, 0, s.SwapDiscard(b.ID, "x.txt", "same"))
	count(a.ID, 1, nil)
	count(b.ID, 1, s.SwapWrite(b.ID, "x.txt", "same"))
	count(b.ID, 0, s.SwapRemove(b.ID, "x.txt"))
	count(a.ID, 1, nil)
	delete(s.windows, 1)
	count(b.ID, 1, nil)
}

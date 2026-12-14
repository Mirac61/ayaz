//go:build !windows

package search

import (
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// A FIFO in the file list must not block the search: it is looked at before it is opened.
func TestFIFOIsSkipped(t *testing.T) {
	root := t.TempDir()
	if err := syscall.Mkfifo(filepath.Join(root, "pipe"), 0o644); err != nil {
		t.Skip("no mkfifo:", err)
	}
	paths := append(write(t, root, map[string]string{"a.txt": "needle\n"}), "pipe")
	done := make(chan []Hit)
	go func() { done <- collect(t, root, paths, Options{Query: "needle"}) }()
	select {
	case hits := <-done:
		if len(hits) != 1 || hits[0].Path != "a.txt" {
			t.Fatalf("hits = %+v", hits)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the search is stuck on the FIFO")
	}
}

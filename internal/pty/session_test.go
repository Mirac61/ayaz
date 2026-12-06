package pty

import (
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestSessionEchoAndClose(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh; the ConPTY side is checked on a real Windows machine")
	}
	s, err := Start(t.TempDir(), 80, 24, "/bin/sh")
	if err != nil {
		t.Fatal(err)
	}
	out := s.Output()
	s.Write([]byte("echo he''llo\n"))
	var got strings.Builder
	deadline := time.After(5 * time.Second)
	for !strings.Contains(got.String(), "hello") {
		select {
		case b := <-out:
			got.Write(b)
		case <-deadline:
			t.Fatalf("no echo, got %q", got.String())
		}
	}
	s.Close()
	for range out { // must close once the shell is gone
	}
}

// A stream that stopped reading (pane closed) must not leave the reader blocked on a full channel forever.
func TestOutputClosesAfterCloseWithoutReader(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs /bin/sh; the ConPTY side is checked on a real Windows machine")
	}
	s, err := Start(t.TempDir(), 80, 24, "/bin/sh", "-c", "yes")
	if err != nil {
		t.Fatal(err)
	}
	_ = s.Output()                     // nobody reads: the 64-slot buffer fills and the reader blocks on send
	time.Sleep(300 * time.Millisecond) // enough for `yes` to fill it
	s.Close()
	deadline := time.Now().Add(2 * time.Second)
	for readerGoroutines() > 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := readerGoroutines(); n > 0 {
		t.Fatalf("%d Output goroutine(s) still blocked after Close", n)
	}
}

// readerGoroutines counts goroutines parked in Session.Output, i.e. a reader whose channel nobody drains.
func readerGoroutines() int {
	buf := make([]byte, 1<<20)
	n := 0
	for _, g := range strings.Split(string(buf[:runtime.Stack(buf, true)]), "\n\n") {
		if strings.Contains(g, "(*Session).Output") {
			n++
		}
	}
	return n
}

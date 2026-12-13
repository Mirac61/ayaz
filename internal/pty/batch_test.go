package pty

import (
	"slices"
	"testing"
	"testing/synctest"
	"time"
)

func run(in chan []byte, window time.Duration, max int) <-chan []byte {
	out := make(chan []byte, 100)
	go func() {
		Batch(in, func(b []byte) error { out <- b; return nil }, window, max)
		close(out)
	}()
	return out
}

func TestFirstChunkAfterIdleIsImmediate(t *testing.T) {
	in := make(chan []byte)
	out := run(in, time.Hour, 1<<20) // a huge window must not delay the echo
	in <- []byte("a")
	select {
	case b := <-out:
		if string(b) != "a" {
			t.Fatalf("got %q", b)
		}
	case <-time.After(time.Second):
		t.Fatal("echo was held back")
	}
	close(in)
}

func TestBurstIsCoalesced(t *testing.T) {
	in := make(chan []byte, 10)
	in <- []byte("1")
	for _, s := range []string{"2", "3", "4"} {
		in <- []byte(s)
	}
	close(in)
	var got []string
	for b := range run(in, 50*time.Millisecond, 1<<20) {
		got = append(got, string(b))
	}
	if len(got) != 2 || got[0] != "1" || got[1] != "234" {
		t.Fatalf("got %q, want [1 234]", got)
	}
}

func TestMaxBytesFlushesEarly(t *testing.T) {
	in := make(chan []byte, 10)
	for _, s := range []string{"x", "aa", "bb", "cc"} {
		in <- []byte(s)
	}
	close(in)
	var got []string
	for b := range run(in, time.Hour, 4) {
		got = append(got, string(b))
	}
	if len(got) != 3 || got[0] != "x" || got[1] != "aabb" || got[2] != "cc" {
		t.Fatalf("got %q, want [x aabb cc]", got)
	}
}

// The timer is reused for every window: a window that ends early (max bytes) must not shorten the next one.
func TestBatchReusesItsTimerAcrossWindows(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		in := make(chan []byte)
		out := make(chan string, 16)
		go func() {
			Batch(in, func(b []byte) error { out <- string(b); return nil }, 100*time.Millisecond, 2)
			close(out)
		}()
		in <- []byte("a")  // after idle: sent at once
		in <- []byte("bc") // reaches max: the window ends early, its timer still running
		time.Sleep(time.Second)
		synctest.Wait()
		in <- []byte("d") // idle again
		in <- []byte("e")
		time.Sleep(10 * time.Millisecond)
		in <- []byte("f") // still inside the window that "e" started
		time.Sleep(time.Second)
		close(in)
		var got []string
		for s := range out {
			got = append(got, s)
		}
		if want := []string{"a", "bc", "d", "ef"}; !slices.Equal(got, want) {
			t.Fatalf("got %q, want %q", got, want)
		}
	})
}

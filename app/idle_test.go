package app

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestIdleTracker_ExitsWhenNoClient(t *testing.T) {
	var called atomic.Bool
	tracker := NewIdleTracker(40*time.Millisecond, func() {
		called.Store(true)
	})
	defer tracker.Stop()

	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if called.Load() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected onIdle to be called after idle timeout with no client")
}

func TestIdleTracker_StaysAliveWithClient(t *testing.T) {
	var called atomic.Bool
	tracker := NewIdleTracker(50*time.Millisecond, func() {
		called.Store(true)
	})
	defer tracker.Stop()

	tracker.Inc()
	time.Sleep(100 * time.Millisecond)
	if called.Load() {
		t.Fatal("expected server to stay alive while client is active")
	}

	tracker.Dec()
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if called.Load() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected onIdle to be called after client disconnected and timeout elapsed")
}

func TestIdleTracker_MiddlewareTracksRequests(t *testing.T) {
	var called atomic.Bool
	tracker := NewIdleTracker(50*time.Millisecond, func() {
		called.Store(true)
	})
	defer tracker.Stop()

	h := tracker.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for range 3 {
		time.Sleep(25 * time.Millisecond)
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
	}
	if called.Load() {
		t.Fatal("expected server to stay alive during periodic requests")
	}
}

func TestIdleTracker_StaysAliveWhileBusy(t *testing.T) {
	var busy atomic.Bool
	busy.Store(true)
	var called atomic.Bool
	tracker := NewIdleTracker(40*time.Millisecond, func() {
		called.Store(true)
	})
	defer tracker.Stop()
	tracker.SetBusyCheck(busy.Load)

	time.Sleep(100 * time.Millisecond)
	if called.Load() {
		t.Fatal("expected server to stay alive while background job is busy")
	}

	busy.Store(false)
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if called.Load() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected onIdle to be called after busy cleared and timeout elapsed")
}

func TestWorkspaceServiceActiveSessions(t *testing.T) {
	ws := NewWorkspaceService(nil)
	if got := ws.ActiveSessions(); got != 0 {
		t.Fatalf("ActiveSessions() = %d, want 0", got)
	}
	w, err := ws.reg.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	srv := &idleTestCloser{}
	if !ws.trackServer(srv, w.ID, true) {
		t.Fatal("trackServer failed")
	}
	if got := ws.ActiveSessions(); got != 1 {
		t.Fatalf("ActiveSessions() = %d, want 1", got)
	}
	ws.trackServer(srv, w.ID, false)
	if got := ws.ActiveSessions(); got != 0 {
		t.Fatalf("ActiveSessions() = %d, want 0", got)
	}
}

type idleTestCloser struct{}

func (f *idleTestCloser) Close() {}

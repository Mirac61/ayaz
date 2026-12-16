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

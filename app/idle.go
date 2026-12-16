package app

import (
	"net/http"
	"sync"
	"time"
)

// IdleTracker monitors HTTP/WebSocket activity and invokes onIdle once
// when no connections are active and no requests have arrived for timeout.
type IdleTracker struct {
	timeout      time.Duration
	onIdle       func()
	busy         func() bool
	mu           sync.Mutex
	active       int
	lastActivity time.Time
	stopped      bool
	stopCh       chan struct{}
}

// NewIdleTracker creates and starts an IdleTracker.
// If timeout <= 0, it does nothing.
func NewIdleTracker(timeout time.Duration, onIdle func()) *IdleTracker {
	t := &IdleTracker{
		timeout:      timeout,
		onIdle:       onIdle,
		lastActivity: time.Now(),
		stopCh:       make(chan struct{}),
	}
	if timeout > 0 && onIdle != nil {
		go t.loop()
	}
	return t
}

// Touch records client activity.
func (t *IdleTracker) Touch() {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.lastActivity = time.Now()
	t.mu.Unlock()
}

// Inc marks a long-lived connection (e.g. WebSocket) as active.
func (t *IdleTracker) Inc() {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.active++
	t.lastActivity = time.Now()
	t.mu.Unlock()
}

// Dec marks a long-lived connection as closed.
func (t *IdleTracker) Dec() {
	if t == nil {
		return
	}
	t.mu.Lock()
	if t.active > 0 {
		t.active--
	}
	t.lastActivity = time.Now()
	t.mu.Unlock()
}

// Stop halts the background idle monitor.
func (t *IdleTracker) Stop() {
	if t == nil {
		return
	}
	t.mu.Lock()
	if !t.stopped {
		t.stopped = true
		close(t.stopCh)
	}
	t.mu.Unlock()
}

// SetBusyCheck registers a predicate that prevents idle exit while background sessions are running.
func (t *IdleTracker) SetBusyCheck(fn func() bool) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.busy = fn
	t.mu.Unlock()
}

// SetOnIdle updates the callback invoked once the server becomes idle.
func (t *IdleTracker) SetOnIdle(fn func()) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.onIdle = fn
	t.mu.Unlock()
}

// Middleware wraps an http.Handler to track active requests and activity timestamps.
func (t *IdleTracker) Middleware(next http.Handler) http.Handler {
	if t == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Inc()
		defer t.Dec()
		next.ServeHTTP(w, r)
	})
}

func (t *IdleTracker) loop() {
	interval := t.timeout / 4
	if interval > time.Second {
		interval = time.Second
	}
	if interval < 5*time.Millisecond {
		interval = 5 * time.Millisecond
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-t.stopCh:
			return
		case <-ticker.C:
			t.mu.Lock()
			if t.busy != nil && t.busy() {
				t.lastActivity = time.Now()
				t.mu.Unlock()
				continue
			}
			idle := t.active == 0 && time.Since(t.lastActivity) >= t.timeout
			if idle {
				t.stopped = true
				close(t.stopCh)
				onIdle := t.onIdle
				t.mu.Unlock()
				if onIdle != nil {
					onIdle()
				}
				return
			}
			t.mu.Unlock()
		}
	}
}

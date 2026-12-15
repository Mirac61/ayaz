// Package store keeps an ordered, duplicate-free list of names.
package store

import "sync"

type Store struct {
	mu    sync.Mutex
	names []string
	seen  map[string]bool
}

func New() *Store { return &Store{seen: map[string]bool{}} }

// Add appends name unless it is already there.
func (s *Store) Add(name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.seen[name] {
		return
	}
	s.seen[name] = true
	s.names = append(s.names, name)
}

// Names returns a copy of the names in insertion order.
func (s *Store) Names() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.names...)
}

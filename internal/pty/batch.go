// Package pty runs shell sessions and batches their output (ADR-0013).
package pty

import "time"

// Batch reads chunks from in and passes them to send, coalesced:
//   - a chunk after idle is sent at once, so a keystroke echo is never held back;
//   - while output keeps coming, chunks are collected for up to window or until max bytes.
//
// It returns when in is closed (after flushing) or send fails.
func Batch(in <-chan []byte, send func([]byte) error, window time.Duration, max int) error {
	t := time.NewTimer(window)
	defer t.Stop()
	for {
		b, ok := <-in
		if !ok {
			return nil
		}
		if err := send(b); err != nil {
			return err
		}
		// Busy: keep batching until a whole window passes without output.
		for {
			buf, open := collect(in, t, window, max)
			if len(buf) > 0 {
				if err := send(buf); err != nil {
					return err
				}
			}
			if !open {
				return nil
			}
			if len(buf) == 0 {
				break
			}
		}
	}
}

// collect gathers chunks until window ends or max bytes are waiting. open is false once in is closed. t is reused
// across calls: it is stopped and drained before each Reset, so a stale tick never ends the next window early.
func collect(in <-chan []byte, t *time.Timer, window time.Duration, max int) (buf []byte, open bool) {
	if !t.Stop() {
		select {
		case <-t.C:
		default:
		}
	}
	t.Reset(window)
	for len(buf) < max {
		select {
		case b, ok := <-in:
			if !ok {
				return buf, false
			}
			buf = append(buf, b...)
		case <-t.C:
			return buf, true
		}
	}
	return buf, true
}

//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestRunFormatterLookupTimeout(t *testing.T) {
	dir := t.TempDir()
	pidFile := filepath.Join(dir, "child.pid")
	shell := filepath.Join(dir, "hang-shell.sh")
	script := "#!/bin/sh\nsleep 30 &\necho $! > " + strconv.Quote(pidFile) + "\nwait\n"
	if err := os.WriteFile(shell, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	_, err := runFormatterWithShell(dir, filepath.Join(dir, "a.cpp"), shell, "nonexistent-formatter-xyz-12345", "x", 150*time.Millisecond)
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("expected timeout error, got %v", err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatalf("lookup timeout took too long: %v", time.Since(start))
	}
	raw, readErr := os.ReadFile(pidFile)
	if readErr == nil {
		if pid, convErr := strconv.Atoi(strings.TrimSpace(string(raw))); convErr == nil && pid > 0 {
			deadline := time.Now().Add(2 * time.Second)
			for time.Now().Before(deadline) {
				if killErr := syscall.Kill(pid, 0); killErr != nil {
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
			if killErr := syscall.Kill(pid, 0); killErr == nil {
				_ = syscall.Kill(pid, syscall.SIGKILL)
				t.Fatalf("probe child pid %d still alive after lookup timeout", pid)
			}
		}
	}
}

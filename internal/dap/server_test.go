package dap

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func skipWithoutSh(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake servers are POSIX sh scripts")
	}
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestStartServerReadyByPatternAndOutput(t *testing.T) {
	skipWithoutSh(t)
	var mu sync.Mutex
	var lines []string
	srv, err := StartServer(
		t.TempDir(),
		"/bin/sh",
		[]string{"-c", `echo "starting up" >&2; echo "Info : Listening on port 3333 for gdb connections"; sleep 30`},
		ServerReady{Pattern: "Listening on port", Timeout: 3 * time.Second},
		func(category, text string) {
			mu.Lock()
			lines = append(lines, category+":"+strings.TrimSpace(text))
			mu.Unlock()
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	waitFor(t, "both output streams", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return strings.Contains(strings.Join(lines, "\n"), "console:starting up") &&
			strings.Contains(strings.Join(lines, "\n"), "console:Info : Listening on port")
	})
}

// Not a test: the debug server of the port tests, which opens its port only after it was started.
func TestHelperListen(t *testing.T) {
	addr := os.Getenv("AYAZ_HELPER_LISTEN")
	if addr == "" {
		return
	}
	if os.Getenv("AYAZ_HELPER_CLOSE_OUTPUT") != "" {
		_ = os.Stdout.Close()
		_ = os.Stderr.Close()
		time.Sleep(300 * time.Millisecond)
	}
	l, err := net.Listen("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	time.Sleep(30 * time.Second)
}

func TestStartServerReadyByPort(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	t.Setenv("AYAZ_HELPER_LISTEN", fmt.Sprintf("127.0.0.1:%d", port))
	srv, err := StartServer(t.TempDir(), os.Args[0], []string{"-test.run=^TestHelperListen$"}, ServerReady{Port: port, Timeout: 5 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
}

func TestStartServerReadyByPortAfterTheOutputClosed(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	t.Setenv("AYAZ_HELPER_LISTEN", fmt.Sprintf("127.0.0.1:%d", port))
	t.Setenv("AYAZ_HELPER_CLOSE_OUTPUT", "1")
	srv, err := StartServer(t.TempDir(), os.Args[0], []string{"-test.run=^TestHelperListen$"}, ServerReady{Port: port, Timeout: 5 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
}

func TestStartServerKeepsTheStreamsApart(t *testing.T) {
	skipWithoutSh(t)
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", `printf 'Starting ...'; sleep 0.1; echo READY >&2; sleep 30`},
		ServerReady{Pattern: "^READY$", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
}

func TestStartServerRefusesABusyPort(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	srv, err := StartServer(t.TempDir(), os.Args[0], nil, ServerReady{Port: l.Addr().(*net.TCPAddr).Port}, nil)
	if err == nil {
		srv.Close()
		t.Fatal("a server was reported ready on a port another program holds")
	}
	if !strings.Contains(err.Error(), "already in use") {
		t.Fatalf("err = %v", err)
	}
}

func TestStartServerNeedsPatternOrPort(t *testing.T) {
	if _, err := StartServer(t.TempDir(), "/bin/sh", nil, ServerReady{}, nil); err == nil {
		t.Fatal("an empty ServerReady was accepted")
	}
}

func TestStartServerTimeoutKillsTheProcess(t *testing.T) {
	skipWithoutSh(t)
	dir := t.TempDir()
	pidFile := filepath.Join(dir, "pid")
	srv, err := StartServer(
		dir,
		"/bin/sh",
		[]string{"-c", fmt.Sprintf(`echo $$ > %q; sleep 30`, pidFile)},
		ServerReady{Pattern: "never", Timeout: 100 * time.Millisecond},
		nil,
	)
	if err == nil || !strings.Contains(err.Error(), "not ready") {
		t.Fatalf("err = %v", err)
	}
	if srv != nil {
		t.Fatal("a timed-out server was returned")
	}
	pid, readErr := os.ReadFile(pidFile)
	if readErr != nil {
		t.Fatal(readErr)
	}
	if exec.Command("kill", "-0", strings.TrimSpace(string(pid))).Run() == nil {
		t.Fatal("the server is still running after the timeout")
	}
}

func TestStartServerEndsBeforeReady(t *testing.T) {
	skipWithoutSh(t)
	_, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", "echo boom >&2"}, ServerReady{Pattern: "never", Timeout: 3 * time.Second}, nil)
	if err == nil || !strings.Contains(err.Error(), "ended before") || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestStartServerInvalidPattern(t *testing.T) {
	if _, err := StartServer(t.TempDir(), "/bin/sh", nil, ServerReady{Pattern: "("}, nil); err == nil {
		t.Fatal("an invalid pattern was accepted")
	}
}

func TestCloseKillsTheServer(t *testing.T) {
	skipWithoutSh(t)
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", "echo READY; sleep 30"}, ServerReady{Pattern: "READY", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	pid := srv.cmd.Process.Pid
	srv.Close()
	srv.Close() // twice is fine
	if exec.Command("kill", "-0", fmt.Sprint(pid)).Run() == nil {
		t.Fatal("the server is still there after Close")
	}
}

func TestStartServerReadsPastALongLine(t *testing.T) {
	skipWithoutSh(t)
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", `head -c 200000 /dev/zero | tr '\0' x; echo; echo READY; sleep 30`},
		ServerReady{Pattern: "READY", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
}

func TestServerIsReapedWhenItEndsAfterReady(t *testing.T) {
	skipWithoutSh(t)
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", "echo READY"}, ServerReady{Pattern: "READY", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	select {
	case <-srv.exited:
	case <-time.After(3 * time.Second):
		t.Fatal("the ended server was not reaped")
	}
}

// A background child that ignores SIGTERM. It writes its PID after the trap is set and the script waits for that.
func termProofChild(pidFile string) string {
	return fmt.Sprintf(`sh -c 'trap "" TERM; echo $$ > "$0"; exec sleep 30' %q & while [ ! -s %[1]q ]; do sleep 0.01; done`, pidFile)
}

func TestSurvivorsAreEndedWhenTheServerExitsAfterReady(t *testing.T) {
	skipWithoutSh(t)
	old := closeGrace
	closeGrace = 200 * time.Millisecond
	defer func() { closeGrace = old }()
	pidFile := filepath.Join(t.TempDir(), "pid")
	script := termProofChild(pidFile) + "; echo READY"
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", script}, ServerReady{Pattern: "READY", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	pid, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	// no Close yet: the survivors are ended while the group ID is still the server's
	waitFor(t, "the child to die", func() bool {
		return exec.Command("kill", "-0", strings.TrimSpace(string(pid))).Run() != nil
	})
}

func TestCloseKillsAChildThatIgnoresSIGTERM(t *testing.T) {
	skipWithoutSh(t)
	old := closeGrace
	closeGrace = 200 * time.Millisecond
	defer func() { closeGrace = old }()
	pidFile := filepath.Join(t.TempDir(), "pid")
	script := termProofChild(pidFile) + "; echo READY; wait"
	srv, err := StartServer(t.TempDir(), "/bin/sh", []string{"-c", script}, ServerReady{Pattern: "READY", Timeout: 3 * time.Second}, nil)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	srv.Close()
	waitFor(t, "the child to die", func() bool {
		return exec.Command("kill", "-0", strings.TrimSpace(string(pid))).Run() != nil
	})
}

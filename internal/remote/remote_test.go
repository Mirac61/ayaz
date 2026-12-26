package remote

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestParseTarget(t *testing.T) {
	host, path, err := ParseTarget("user@vm:~/code/proj")
	if err != nil || host != "user@vm" || path != "~/code/proj" {
		t.Fatalf("got (%q, %q, %v), want (user@vm, ~/code/proj, nil)", host, path, err)
	}
	for _, bad := range []string{"", "hostonly", ":path", "host:", "-oProxyCommand=id:/tmp", "-vm:/tmp", "bad host:/tmp", "a/b:/tmp"} {
		if _, _, err := ParseTarget(bad); err == nil {
			t.Errorf("ParseTarget(%q) expected error, got nil", bad)
		}
	}
}

func TestParseAyazURL(t *testing.T) {
	raw, port, tok, err := ParseAyazURL("AYAZ_URL=http://127.0.0.1:41234/?token=abc123\n")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if raw != "http://127.0.0.1:41234/?token=abc123" || port != 41234 || tok != "abc123" {
		t.Fatalf("got (%q, %d, %q)", raw, port, tok)
	}
	for _, bad := range []string{
		"http://127.0.0.1:41234/?token=abc",
		"AYAZ_URL=http://127.0.0.1/?token=abc",
		"AYAZ_URL=http://127.0.0.1:41234/",
	} {
		if _, _, _, err := ParseAyazURL(bad); err == nil {
			t.Errorf("ParseAyazURL(%q) expected error, got nil", bad)
		}
	}
}

func installFakeBin(t *testing.T, name, script string) string {
	t.Helper()
	dir := t.TempDir()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte("#!/bin/sh\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestDetectArch(t *testing.T) {
	ctx := context.Background()

	dir := installFakeBin(t, "ssh", `echo "Linux x86_64"`)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	goos, goarch, err := DetectArch(ctx, "vm")
	if err != nil || goos != "linux" || goarch != "amd64" {
		t.Fatalf("got (%q, %q, %v)", goos, goarch, err)
	}

	dir = installFakeBin(t, "ssh", `echo "Linux aarch64"`)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	goos, goarch, err = DetectArch(ctx, "vm")
	if err != nil || goos != "linux" || goarch != "arm64" {
		t.Fatalf("got (%q, %q, %v)", goos, goarch, err)
	}

	dir = installFakeBin(t, "ssh", `echo "Linux mips64"`)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	if _, _, err := DetectArch(ctx, "vm"); err == nil {
		t.Fatal("expected error for unsupported arch")
	}

	dir = installFakeBin(t, "ssh", `echo "Permission denied" >&2; exit 255`)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	_, _, err = DetectArch(ctx, "vm")
	if err == nil || !strings.Contains(err.Error(), "Permission denied") {
		t.Fatalf("expected stderr in error, got %v", err)
	}
}

func makeTestTarGz(t *testing.T, content []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	hdr := &tar.Header{Name: "ayaz-server", Mode: 0o755, Size: int64(len(content))}
	if err := tw.WriteHeader(hdr); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write(content); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestEnsureServerCachedSkipsCopy(t *testing.T) {
	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
exit 0
`, logFile)
	scpScript := fmt.Sprintf(`#!/bin/sh
echo "scp $*" >> %q
exit 1
`, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "scp"), []byte(scpScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	p, err := EnsureServer(context.Background(), "vm", "linux", "amd64", Config{Version: "0.26.0"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p != "~/.cache/ayaz/server-0.26.0" {
		t.Fatalf("unexpected path: %q", p)
	}
	logged, _ := os.ReadFile(logFile)
	if strings.Contains(string(logged), "scp") {
		t.Fatalf("expected scp not to be called, log:\n%s", logged)
	}
}

func TestEnsureServerDownloadAndSHA256(t *testing.T) {
	archive := makeTestTarGz(t, []byte("#!/bin/sh\necho server\n"))
	sum := sha256.Sum256(archive)
	goodHex := hex.EncodeToString(sum[:])

	var serveBadHash bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ayaz-server-linux-amd64.tar.gz":
			_, _ = w.Write(archive)
		case "/ayaz-server-linux-amd64.tar.gz.sha256":
			if serveBadHash {
				_, _ = w.Write([]byte(strings.Repeat("0", 64) + "  ayaz-server-linux-amd64.tar.gz\n"))
			} else {
				_, _ = w.Write([]byte(goodHex + "  ayaz-server-linux-amd64.tar.gz\n"))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
if [ "$3" = "test" ]; then
  exit 1
fi
exit 0
`, logFile)
	scpScript := fmt.Sprintf(`#!/bin/sh
echo "scp $*" >> %q
exit 0
`, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "scp"), []byte(scpScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	// Bad hash must abort before scp.
	serveBadHash = true
	_, err := EnsureServer(context.Background(), "vm", "linux", "amd64", Config{
		Version:        "0.26.0",
		ReleaseBaseURL: srv.URL,
	})
	if err == nil || !strings.Contains(err.Error(), "sha256 mismatch") {
		t.Fatalf("expected sha256 mismatch error, got %v", err)
	}

	// Good hash succeeds and calls scp.
	serveBadHash = false
	_, err = EnsureServer(context.Background(), "vm", "linux", "amd64", Config{
		Version:        "0.26.0",
		ReleaseBaseURL: srv.URL,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	logged, _ := os.ReadFile(logFile)
	if !strings.Contains(string(logged), "scp -- ") {
		t.Fatalf("expected scp with '--' to be called, log:\n%s", logged)
	}
	if !strings.Contains(string(logged), "ssh -- vm ") {
		t.Fatalf("expected ssh with '--' before host, log:\n%s", logged)
	}
}

func TestStartSession(t *testing.T) {
	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
if [ "$3" = "uname" ]; then
  echo "Linux x86_64"
  exit 0
fi
if [ "$3" = "test" ]; then
  exit 0
fi
if [ "$1" = "-L" ]; then
  echo "AYAZ_URL=http://127.0.0.1:18888/?token=tok123"
  exec sleep 10
  exit 0
fi
exit 0
`, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	sess, err := Start(context.Background(), Config{
		Target:    "user@vm:/srv/proj",
		Version:   "0.26.0",
		LocalPort: 18888,
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = sess.Close() }()

	if sess.LocalURL != "http://127.0.0.1:18888/?token=tok123" {
		t.Fatalf("unexpected LocalURL: %q", sess.LocalURL)
	}
	logged, _ := os.ReadFile(logFile)
	if !strings.Contains(string(logged), "WAILS_SERVER_PORT=18888") {
		t.Fatalf("expected WAILS_SERVER_PORT=18888 in ssh command, got:\n%s", logged)
	}
}

func TestStartSessionPortMismatch(t *testing.T) {
	binDir := t.TempDir()
	sshScript := `#!/bin/sh
if [ "$3" = "uname" ]; then
  echo "Linux x86_64"
  exit 0
fi
if [ "$3" = "test" ]; then
  exit 0
fi
if [ "$1" = "-L" ]; then
  echo "AYAZ_URL=http://127.0.0.1:19999/?token=tok123"
  exec sleep 10
  exit 0
fi
exit 0
`
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	_, err := Start(context.Background(), Config{
		Target:    "user@vm:/srv/proj",
		Version:   "0.26.0",
		LocalPort: 18888,
	})
	if err == nil || !strings.Contains(err.Error(), "does not match tunnel port") {
		t.Fatalf("expected port mismatch error, got %v", err)
	}
}

func TestRejectsOptionAndShellInjection(t *testing.T) {
	ctx := context.Background()
	if _, _, err := DetectArch(ctx, "-oProxyCommand=id"); err == nil {
		t.Fatal("expected DetectArch to reject host starting with '-'")
	}
	if _, err := EnsureServer(ctx, "vm", "linux", "amd64", Config{Version: "0.26.0;id"}); err == nil {
		t.Fatal("expected EnsureServer to reject unsafe version")
	}

	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
printf 'ssh:' >> %q
for a in "$@"; do
  printf ' [%%s]' "$a" >> %q
done
printf '\n' >> %q
if [ "$3" = "uname" ]; then
  echo "Linux x86_64"
  exit 0
fi
if [ "$3" = "test" ]; then
  exit 0
fi
if [ "$1" = "-L" ]; then
  echo "AYAZ_URL=http://127.0.0.1:18889/?token=tok"
  exec sleep 10
  exit 0
fi
exit 0
`, logFile, logFile, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	sess, err := Start(ctx, Config{
		Target:    "user@vm:~/my proj;id",
		Version:   "0.26.0",
		LocalPort: 18889,
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = sess.Close() }()

	logged, _ := os.ReadFile(logFile)
	s := string(logged)
	if !strings.Contains(s, "[--] [user@vm]") {
		t.Fatalf("expected '--' before host in ssh args, got:\n%s", s)
	}
	// The workspace is quoted inside the remote script, which is itself quoted as a single ssh arg.
	if !strings.Contains(s, `~/'\''my proj;id'\''`) {
		t.Fatalf("expected shell-quoted workspace in ssh args, got:\n%s", s)
	}
}

func TestStartSessionTimeoutAndStderr(t *testing.T) {
	binDir := t.TempDir()
	sshScript := `#!/bin/sh
if [ "$3" = "uname" ]; then
  echo "Linux x86_64"
  exit 0
fi
if [ "$3" = "test" ]; then
  exit 0
fi
if [ "$1" = "-L" ]; then
  echo "Enter passphrase for key:" >&2
  exec sleep 10
  exit 0
fi
exit 0
`
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	var liveStderr bytes.Buffer
	_, err := Start(context.Background(), Config{
		Target:       "user@vm:/srv/proj",
		Version:      "0.26.0",
		LocalPort:    18890,
		StartTimeout: 80 * time.Millisecond,
		Stderr:       &liveStderr,
	})
	if err == nil || !strings.Contains(err.Error(), "timed out waiting for AYAZ_URL") {
		t.Fatalf("expected timeout error, got %v", err)
	}
	if !strings.Contains(err.Error(), "Enter passphrase for key:") {
		t.Fatalf("expected stderr in timeout error, got %v", err)
	}
	if !strings.Contains(liveStderr.String(), "Enter passphrase for key:") {
		t.Fatalf("expected live stderr forwarding, got %q", liveStderr.String())
	}
}

func TestSessionReconnectsOnTunnelDrop(t *testing.T) {
	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
if [ "$3" = "uname" ]; then
  echo "Linux x86_64"
  exit 0
fi
if [ "$3" = "test" ]; then
  exit 0
fi
if [ "$1" = "-L" ]; then
  echo "AYAZ_URL=http://127.0.0.1:18889/?token=tok123"
  exit 1
fi
if [ "$1" = "-N" ] && [ "$2" = "-L" ]; then
  exec sleep 10
fi
exit 0
`, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	sess, err := Start(context.Background(), Config{
		Target:    "user@vm:/srv/proj",
		Version:   "0.26.0",
		LocalPort: 18889,
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = sess.Close() }()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		logged, _ := os.ReadFile(logFile)
		s := string(logged)
		if strings.Contains(s, "ssh -N -L 18889:127.0.0.1:18889") &&
			strings.Contains(s, "ExitOnForwardFailure=yes") &&
			strings.Contains(s, "ServerAliveInterval=10") {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	logged, _ := os.ReadFile(logFile)
	t.Fatalf("expected ssh -N -L reconnect call with keepalive/forward flags, log:\n%s", logged)
}

func TestSessionReconnectStopsAfterWindowOnImmediateFailure(t *testing.T) {
	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
exit 255
`, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	initCmd := exec.Command("true")
	if err := initCmd.Start(); err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ctx:            context.Background(),
		host:           "user@vm",
		forward:        "18890:127.0.0.1:18890",
		reconnectWin:   120 * time.Millisecond,
		initialBackoff: 20 * time.Millisecond,
		maxBackoff:     40 * time.Millisecond,
		healthyMin:     time.Second,
		cmd:            initCmd,
		closeCh:        make(chan struct{}),
		doneCh:         make(chan struct{}),
	}
	go sess.supervise()

	select {
	case <-sess.doneCh:
	case <-time.After(2 * time.Second):
		_ = sess.Close()
		t.Fatal("supervise did not stop after reconnect window elapsed")
	}

	logged, _ := os.ReadFile(logFile)
	if !strings.Contains(string(logged), "ssh -N -L 18890:127.0.0.1:18890") {
		t.Fatalf("expected reconnect attempts in log, got:\n%s", logged)
	}
}

func TestSessionCloseInterruptsBackoff(t *testing.T) {
	initCmd := exec.Command("true")
	if err := initCmd.Start(); err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ctx:            context.Background(),
		host:           "user@vm",
		forward:        "18891:127.0.0.1:18891",
		reconnectWin:   30 * time.Second,
		initialBackoff: 10 * time.Second,
		maxBackoff:     10 * time.Second,
		healthyMin:     5 * time.Second,
		cmd:            initCmd,
		closeCh:        make(chan struct{}),
		doneCh:         make(chan struct{}),
	}
	go sess.supervise()

	// Give supervise a moment to enter reconnect backoff sleep.
	time.Sleep(30 * time.Millisecond)

	start := time.Now()
	if err := sess.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("Close blocked for %v during reconnect backoff", elapsed)
	}
}

func TestShellQuotePathAndRemoteCmd(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)

	injected := filepath.Join(t.TempDir(), "pwned")
	binPath := filepath.Join(t.TempDir(), "ayaz server")
	outFile := filepath.Join(t.TempDir(), "args.txt")

	binScript := fmt.Sprintf("#!/bin/sh\nprintf '%%s\\n' \"$2\" > %q\necho 'AYAZ_URL=http://127.0.0.1:41234/?token=tok'\n", outFile)
	if err := os.WriteFile(binPath, []byte(binScript), 0o755); err != nil {
		t.Fatal(err)
	}

	wsArg := "~/my 'proj'; touch " + injected
	remoteCmd := buildRemoteStartCmd(binPath, wsArg)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "sh", "-c", remoteCmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("remoteCmd failed: %v", err)
	}
	if strings.TrimSpace(string(out)) != "AYAZ_URL=http://127.0.0.1:41234/?token=tok" {
		t.Fatalf("unexpected stdout: %q", string(out))
	}
	if _, err := os.Stat(injected); !os.IsNotExist(err) {
		t.Fatalf("shell injection executed: %s exists", injected)
	}
	gotWS, err := os.ReadFile(outFile)
	if err != nil {
		t.Fatal(err)
	}
	wantWS := filepath.Join(home, "my 'proj'; touch "+injected)
	if strings.TrimSpace(string(gotWS)) != wantWS {
		t.Fatalf("workspace arg = %q, want %q", strings.TrimSpace(string(gotWS)), wantWS)
	}
}

func TestBuildRemoteStartCmdDetachesStdio(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)

	stdioFile := filepath.Join(t.TempDir(), "stdio.txt")
	binPath := filepath.Join(t.TempDir(), "fake-server")
	// Check that fd 0, 1, 2 are NOT pipes (detached from SSH stdio).
	binScript := fmt.Sprintf(`#!/bin/sh
if [ -p /dev/stdin ] || [ -p /dev/stdout ] || [ -p /dev/stderr ]; then
  echo "pipe" > %q
else
  echo "detached" > %q
fi
echo "AYAZ_URL=http://127.0.0.1:41234/?token=tok"
`, stdioFile, stdioFile)
	if err := os.WriteFile(binPath, []byte(binScript), 0o755); err != nil {
		t.Fatal(err)
	}

	remoteCmd := buildRemoteStartCmd(binPath, "/tmp")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "sh", "-c", remoteCmd).Output()
	if err != nil {
		t.Fatalf("remoteCmd failed: %v", err)
	}
	if !strings.Contains(string(out), "AYAZ_URL=") {
		t.Fatalf("expected AYAZ_URL, got %q", string(out))
	}
	got, err := os.ReadFile(stdioFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(got)) != "detached" {
		t.Fatalf("server stdio was %q, want detached", strings.TrimSpace(string(got)))
	}
}

func TestSessionRetryReconnectResumesAfterPause(t *testing.T) {
	binDir := t.TempDir()
	logFile := filepath.Join(t.TempDir(), "calls.log")
	allowFile := filepath.Join(t.TempDir(), "allow")
	sshScript := fmt.Sprintf(`#!/bin/sh
echo "ssh $*" >> %q
if [ -f %q ]; then
  echo "started" >> %q
  exec sleep 10
fi
exit 255
`, logFile, allowFile, logFile)
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	initCmd := exec.Command("true")
	if err := initCmd.Start(); err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ctx:            context.Background(),
		host:           "user@vm",
		forward:        "18892:127.0.0.1:18892",
		reconnectWin:   80 * time.Millisecond,
		initialBackoff: 15 * time.Millisecond,
		maxBackoff:     30 * time.Millisecond,
		healthyMin:     time.Second,
		cmd:            initCmd,
		closeCh:        make(chan struct{}),
		retryCh:        make(chan struct{}, 1),
		doneCh:         make(chan struct{}),
	}
	go sess.supervise()
	defer func() { _ = sess.Close() }()

	// Wait past the initial reconnect window so supervise enters the pause loop (for !ok).
	time.Sleep(160 * time.Millisecond)
	select {
	case <-sess.doneCh:
		t.Fatal("supervise exited instead of waiting in pause loop when retryCh is non-nil")
	default:
	}

	if err := os.WriteFile(allowFile, []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}
	sess.RetryReconnect()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		logged, _ := os.ReadFile(logFile)
		if strings.Contains(string(logged), "started") {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	logged, _ := os.ReadFile(logFile)
	t.Fatalf("expected RetryReconnect to resume and start ssh tunnel, log:\n%s", logged)
}

func TestSessionCloseDuringPause(t *testing.T) {
	binDir := t.TempDir()
	sshScript := "#!/bin/sh\nexit 255\n"
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	initCmd := exec.Command("true")
	if err := initCmd.Start(); err != nil {
		t.Fatal(err)
	}
	sess := &Session{
		ctx:            context.Background(),
		host:           "user@vm",
		forward:        "18893:127.0.0.1:18893",
		reconnectWin:   50 * time.Millisecond,
		initialBackoff: 15 * time.Millisecond,
		maxBackoff:     20 * time.Millisecond,
		healthyMin:     time.Second,
		cmd:            initCmd,
		closeCh:        make(chan struct{}),
		retryCh:        make(chan struct{}, 1),
		doneCh:         make(chan struct{}),
	}
	go sess.supervise()

	time.Sleep(120 * time.Millisecond)
	select {
	case <-sess.doneCh:
		t.Fatal("supervise exited before Close while paused on retryCh")
	default:
	}

	start := time.Now()
	if err := sess.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("Close blocked for %v while paused", elapsed)
	}
}

func TestSessionDrainRetryAndImmediateReconnect(t *testing.T) {
	// Nil receiver / nil retryCh safety.
	var nilSess *Session
	nilSess.RetryReconnect()
	sessNoRetry := &Session{}
	sessNoRetry.RetryReconnect()
	sessNoRetry.drainRetry()

	binDir := t.TempDir()
	sshScript := "#!/bin/sh\nexec sleep 10\n"
	if err := os.WriteFile(filepath.Join(binDir, "ssh"), []byte(sshScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+":"+os.Getenv("PATH"))

	sess := &Session{
		ctx:            context.Background(),
		host:           "user@vm",
		forward:        "18894:127.0.0.1:18894",
		initialBackoff: 10 * time.Second,
		maxBackoff:     10 * time.Second,
		closeCh:        make(chan struct{}),
		retryCh:        make(chan struct{}, 1),
		doneCh:         make(chan struct{}),
	}
	// Non-blocking send when buffer is full.
	sess.RetryReconnect()
	sess.RetryReconnect()
	if len(sess.retryCh) != 1 {
		t.Fatalf("expected retryCh len 1, got %d", len(sess.retryCh))
	}

	// drainRetry empties retryCh.
	sess.drainRetry()
	if len(sess.retryCh) != 0 {
		t.Fatalf("expected retryCh empty after drainRetry, got %d", len(sess.retryCh))
	}

	// immediate=true skips the 10s initial backoff on the first attempt.
	start := time.Now()
	ok, _ := sess.reconnect(time.Now().Add(2*time.Second), 10*time.Second, true)
	elapsed := time.Since(start)
	if !ok {
		t.Fatal("expected immediate reconnect to succeed")
	}
	if elapsed > time.Second {
		t.Fatalf("immediate reconnect waited %v (expected no backoff sleep)", elapsed)
	}
	close(sess.doneCh)
	_ = sess.Close()
}

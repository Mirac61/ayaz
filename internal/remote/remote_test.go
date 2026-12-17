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
	if !strings.Contains(s, "[~/'my proj;id']") {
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

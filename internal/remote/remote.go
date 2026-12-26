package remote

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	defaultReleaseBase     = "https://github.com/Mirac61/ayaz/releases/download"
	defaultStartTimeout    = 30 * time.Second
	maxStderrCapture       = 64 * 1024
	defaultReconnectWindow = 60 * time.Second
	defaultInitialBackoff  = 500 * time.Millisecond
	maxReconnectBackoff    = 10 * time.Second
	reconnectHealthyMin    = 5 * time.Second
)

// Config configures a remote SSH session.
type Config struct {
	Target         string        // user@host:/path or host:/path
	Version        string        // Ayaz version, e.g. "0.26.0"
	ReleaseBaseURL string        // optional override for testing
	LocalPort      int           // optional local port; 0 = pick a free port
	RemotePort     int           // optional remote port; 0 = reuse LocalPort
	StartTimeout   time.Duration // optional startup deadline waiting for AYAZ_URL; 0 = 30s
	Stderr         io.Writer     // optional writer for live SSH stderr; nil = os.Stderr
	HTTPClient     *http.Client
}

// Session represents a running remote Ayaz server over an SSH tunnel.
type Session struct {
	LocalURL       string
	ctx            context.Context
	host           string
	forward        string
	reconnectWin   time.Duration
	initialBackoff time.Duration
	maxBackoff     time.Duration
	healthyMin     time.Duration
	mu             sync.Mutex
	cmd            *exec.Cmd
	cmdStderr      *cappedBuffer
	closed         atomic.Bool
	closeOnce      sync.Once
	closeCh        chan struct{}
	retryCh        chan struct{}
	doneCh         chan struct{}
}

// RetryReconnect wakes the supervisor after a reconnect window expires and starts a fresh tunnel rebuild immediately.
func (s *Session) RetryReconnect() {
	if s == nil || s.closed.Load() || s.retryCh == nil {
		return
	}
	select {
	case s.retryCh <- struct{}{}:
	default:
	}
}

// Close stops the underlying SSH process and any reconnect loop.
func (s *Session) Close() error {
	if s == nil {
		return nil
	}
	s.closeOnce.Do(func() {
		s.closed.Store(true)
		if s.closeCh != nil {
			close(s.closeCh)
		}
	})
	s.mu.Lock()
	cmd := s.cmd
	s.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	if s.doneCh != nil {
		<-s.doneCh
	}
	return nil
}

func (s *Session) supervise() {
	defer close(s.doneCh)
	var deadline time.Time
	backoff := s.initialBackoff
	connStart := time.Now()
	for {
		s.mu.Lock()
		cmd := s.cmd
		cmdStderr := s.cmdStderr
		s.mu.Unlock()
		if cmd == nil {
			return
		}
		err := cmd.Wait()
		if s.closed.Load() || s.ctx.Err() != nil {
			return
		}
		if time.Since(connStart) >= s.healthyMin {
			deadline = time.Time{}
			backoff = s.initialBackoff
		}
		if deadline.IsZero() {
			deadline = time.Now().Add(s.reconnectWin)
		}
		var ok bool
		ok, backoff = s.reconnect(deadline, backoff, false)
		for !ok {
			if s.closed.Load() || s.ctx.Err() != nil {
				return
			}
			if msg := cmdStderr.String(); msg != "" {
				log.Printf("remote: ssh tunnel to %s paused (%v): %s", s.host, err, msg)
			} else {
				log.Printf("remote: ssh tunnel to %s paused: %v", s.host, err)
			}
			if s.retryCh == nil {
				return
			}
			select {
			case <-s.retryCh:
				deadline = time.Now().Add(s.reconnectWin)
				backoff = s.initialBackoff
				ok, backoff = s.reconnect(deadline, backoff, true)
			case <-s.closeCh:
				return
			case <-s.ctx.Done():
				return
			}
		}
		s.drainRetry()
		connStart = time.Now()
	}
}

func (s *Session) drainRetry() {
	if s.retryCh == nil {
		return
	}
	for {
		select {
		case <-s.retryCh:
		default:
			return
		}
	}
}

func (s *Session) reconnect(deadline time.Time, backoff time.Duration, immediate bool) (bool, time.Duration) {
	s.drainRetry()
	first := true
	for time.Now().Before(deadline) {
		if s.closed.Load() || s.ctx.Err() != nil {
			return false, backoff
		}
		if !immediate || !first {
			timer := time.NewTimer(backoff)
			select {
			case <-timer.C:
			case <-s.closeCh:
				timer.Stop()
				return false, backoff
			case <-s.ctx.Done():
				timer.Stop()
				return false, backoff
			}
		}
		first = false
		if s.closed.Load() || s.ctx.Err() != nil {
			return false, backoff
		}
		nextBackoff := backoff * 2
		if nextBackoff > s.maxBackoff {
			nextBackoff = s.maxBackoff
		}
		cmd := exec.CommandContext(
			s.ctx,
			"ssh",
			"-N",
			"-L", s.forward,
			"-o", "ExitOnForwardFailure=yes",
			"-o", "ServerAliveInterval=10",
			"-o", "ServerAliveCountMax=3",
			"--", s.host,
		)
		stderr := &cappedBuffer{max: 4096}
		cmd.Stderr = stderr
		cmd.WaitDelay = 500 * time.Millisecond
		if err := cmd.Start(); err == nil {
			s.mu.Lock()
			if s.closed.Load() || s.ctx.Err() != nil {
				s.mu.Unlock()
				if cmd.Process != nil {
					_ = cmd.Process.Kill()
				}
				_ = cmd.Wait()
				return false, nextBackoff
			}
			s.cmd = cmd
			s.cmdStderr = stderr
			s.mu.Unlock()
			return true, nextBackoff
		}
		backoff = nextBackoff
	}
	return false, backoff
}

// ParseTarget splits "user@host:/path" or "host:/path" into host and path.
func ParseTarget(target string) (host, path string, err error) {
	i := strings.Index(target, ":")
	if i <= 0 || i == len(target)-1 {
		return "", "", fmt.Errorf("invalid remote target %q: expected [user@]host:/path", target)
	}
	host = target[:i]
	path = target[i+1:]
	if err := validateHost(host); err != nil {
		return "", "", err
	}
	if strings.ContainsRune(path, 0) {
		return "", "", fmt.Errorf("invalid remote path in target %q", target)
	}
	return host, path, nil
}

func validateHost(host string) error {
	if host == "" {
		return errors.New("invalid remote host: empty")
	}
	if strings.HasPrefix(host, "-") {
		return fmt.Errorf("invalid remote host %q: must not start with '-'", host)
	}
	for _, r := range host {
		if r < 0x20 || r == 0x7f || r == ' ' || r == '\t' || r == '/' || r == ':' {
			return fmt.Errorf("invalid remote host %q", host)
		}
	}
	return nil
}

func validateVersion(version string) error {
	if version == "" {
		return errors.New("invalid version: empty")
	}
	for _, r := range version {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("invalid version %q", version)
		}
	}
	if strings.ContainsAny(version, " \t/\\'\";$|&<>()`*?~") {
		return fmt.Errorf("invalid version %q", version)
	}
	return nil
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}

// DetectArch runs `ssh <host> uname -sm` and maps the result to Go OS/arch.
func DetectArch(ctx context.Context, host string) (goos, goarch string, err error) {
	out, err := runSSH(ctx, host, "uname", "-sm")
	if err != nil {
		return "", "", err
	}
	return ArchFromUname(out)
}

// ArchFromUname maps the output of `uname -sm` to the Go OS/arch of a released server.
func ArchFromUname(out string) (goos, goarch string, err error) {
	fields := strings.Fields(out)
	if len(fields) < 2 {
		return "", "", fmt.Errorf("unexpected uname -sm output: %q", strings.TrimSpace(out))
	}
	sys, mach := fields[0], fields[1]
	if sys != "Linux" {
		return "", "", fmt.Errorf("unsupported remote OS %q (only Linux is supported)", sys)
	}
	switch mach {
	case "x86_64", "amd64":
		return "linux", "amd64", nil
	case "aarch64", "arm64":
		return "linux", "arm64", nil
	default:
		return "", "", fmt.Errorf("unsupported remote architecture %q", mach)
	}
}

// RemoteServerPath returns the expected cache path of the server binary on the remote host.
func RemoteServerPath(version string) string {
	return fmt.Sprintf("~/.cache/ayaz/server-%s", version)
}

// ParseAyazURL parses an AYAZ_URL=... line and returns the full URL, port, and token.
func ParseAyazURL(line string) (rawURL string, port int, token string, err error) {
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, "AYAZ_URL=") {
		return "", 0, "", fmt.Errorf("missing AYAZ_URL= prefix in %q", line)
	}
	rawURL = strings.TrimPrefix(line, "AYAZ_URL=")
	u, err := url.Parse(rawURL)
	if err != nil {
		return "", 0, "", fmt.Errorf("invalid AYAZ_URL %q: %w", rawURL, err)
	}
	portStr := u.Port()
	if portStr == "" {
		return "", 0, "", fmt.Errorf("AYAZ_URL %q has no port", rawURL)
	}
	port, err = strconv.Atoi(portStr)
	if err != nil {
		return "", 0, "", fmt.Errorf("invalid port in AYAZ_URL %q: %w", rawURL, err)
	}
	token = u.Query().Get("token")
	if token == "" {
		return "", 0, "", fmt.Errorf("AYAZ_URL %q has no token", rawURL)
	}
	return rawURL, port, token, nil
}

// EnsureServer checks whether the server binary exists on the remote host,
// and if not, downloads the release archive, verifies its sha256, and copies it via scp.
func EnsureServer(ctx context.Context, host, goos, goarch string, cfg Config) (string, error) {
	if err := validateHost(host); err != nil {
		return "", err
	}
	if err := validateVersion(cfg.Version); err != nil {
		return "", err
	}
	remotePath := RemoteServerPath(cfg.Version)
	if _, err := runSSH(ctx, host, "test", "-x", shellQuotePath(remotePath)); err == nil {
		return remotePath, nil
	}

	binBytes, err := DownloadServer(ctx, goos, goarch, cfg)
	if err != nil {
		return "", err
	}

	tmpFile, err := os.CreateTemp("", "ayaz-server-*")
	if err != nil {
		return "", err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	if _, err := tmpFile.Write(binBytes); err != nil {
		_ = tmpFile.Close()
		return "", err
	}
	if err := tmpFile.Close(); err != nil {
		return "", err
	}
	if err := os.Chmod(tmpPath, 0o755); err != nil {
		return "", err
	}

	if _, err := runSSH(ctx, host, "mkdir", "-p", shellQuotePath("~/.cache/ayaz")); err != nil {
		return "", err
	}

	scpCmd := exec.CommandContext(ctx, "scp", "--", tmpPath, fmt.Sprintf("%s:%s", host, remotePath))
	var stderr bytes.Buffer
	scpCmd.Stderr = &stderr
	if err := scpCmd.Run(); err != nil {
		return "", fmt.Errorf("scp failed: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	return remotePath, nil
}

// DownloadServer fetches the released server binary of cfg.Version and checks it against its sha256.
func DownloadServer(ctx context.Context, goos, goarch string, cfg Config) ([]byte, error) {
	if err := validateVersion(cfg.Version); err != nil {
		return nil, err
	}
	base := cfg.ReleaseBaseURL
	if base == "" {
		base = fmt.Sprintf("%s/v%s", defaultReleaseBase, cfg.Version)
	}
	base = strings.TrimRight(base, "/")
	archiveName := fmt.Sprintf("ayaz-server-%s-%s.tar.gz", goos, goarch)
	archiveURL := base + "/" + archiveName
	shaURL := archiveURL + ".sha256"

	client := cfg.HTTPClient
	if client == nil {
		client = http.DefaultClient
	}

	expectedHex, err := fetchSHA256(ctx, client, shaURL)
	if err != nil {
		return nil, err
	}
	archiveBytes, err := fetchBytes(ctx, client, archiveURL)
	if err != nil {
		return nil, err
	}

	sum := sha256.Sum256(archiveBytes)
	actualHex := hex.EncodeToString(sum[:])
	if !strings.EqualFold(actualHex, expectedHex) {
		return nil, fmt.Errorf("sha256 mismatch for %s: got %s, want %s", archiveName, actualHex, expectedHex)
	}

	return extractServerBinary(archiveBytes)
}

// Start connects to the remote host, ensures the server binary is present,
// starts it over an SSH port-forwarding tunnel, and returns the local session.
func Start(ctx context.Context, cfg Config) (*Session, error) {
	host, workspace, err := ParseTarget(cfg.Target)
	if err != nil {
		return nil, err
	}
	goos, goarch, err := DetectArch(ctx, host)
	if err != nil {
		return nil, err
	}
	remoteBin, err := EnsureServer(ctx, host, goos, goarch, cfg)
	if err != nil {
		return nil, err
	}

	localPort := cfg.LocalPort
	if localPort == 0 {
		p, err := freePort()
		if err != nil {
			return nil, err
		}
		localPort = p
	}
	remotePort := cfg.RemotePort
	if remotePort == 0 {
		remotePort = localPort
	}

	forward := fmt.Sprintf("%d:127.0.0.1:%d", localPort, remotePort)
	remoteCmd := buildRemoteStartCmd(remoteBin, workspace)
	cmd := exec.CommandContext(
		ctx,
		"ssh",
		"-L", forward,
		"-o", "ExitOnForwardFailure=yes",
		"-o", "ServerAliveInterval=10",
		"-o", "ServerAliveCountMax=3",
		"--", host,
		"env", fmt.Sprintf("WAILS_SERVER_PORT=%d", remotePort),
		"sh", "-c", shellQuote(remoteCmd),
	)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderrOut := cfg.Stderr
	if stderrOut == nil {
		stderrOut = os.Stderr
	}
	var stderrBuf cappedBuffer
	cmd.Stderr = io.MultiWriter(stderrOut, &stderrBuf)
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("ssh start failed: %w", err)
	}

	timeout := cfg.StartTimeout
	if timeout <= 0 {
		timeout = defaultStartTimeout
	}

	type scanResult struct {
		line string
		err  error
		eof  bool
	}
	lines := make(chan scanResult, 1)
	go func() {
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(strings.TrimSpace(line), "AYAZ_URL=") {
				lines <- scanResult{line: line}
				// Drain remaining stdout so the remote process never blocks on a full pipe.
				_, _ = io.Copy(io.Discard, stdout)
				return
			}
		}
		if err := scanner.Err(); err != nil {
			lines <- scanResult{err: err}
			return
		}
		lines <- scanResult{eof: true}
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()

	killAndWait := func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}

	select {
	case res := <-lines:
		if res.err != nil {
			killAndWait()
			return nil, fmt.Errorf("reading ssh output: %w", res.err)
		}
		if res.eof {
			waitErr := cmd.Wait()
			if msg := strings.TrimSpace(stderrBuf.String()); msg != "" {
				return nil, fmt.Errorf("remote server exited without AYAZ_URL (%v): %s", waitErr, msg)
			}
			return nil, fmt.Errorf("remote server exited without AYAZ_URL: %w", waitErr)
		}
		_, ayazPort, token, err := ParseAyazURL(res.line)
		if err != nil {
			killAndWait()
			return nil, err
		}
		if ayazPort != remotePort {
			killAndWait()
			return nil, fmt.Errorf("remote server port %d does not match tunnel port %d", ayazPort, remotePort)
		}
		localURL := fmt.Sprintf("http://127.0.0.1:%d/?token=%s", localPort, url.QueryEscape(token))
		sess := &Session{
			LocalURL:       localURL,
			ctx:            ctx,
			host:           host,
			forward:        forward,
			reconnectWin:   defaultReconnectWindow,
			initialBackoff: defaultInitialBackoff,
			maxBackoff:     maxReconnectBackoff,
			healthyMin:     reconnectHealthyMin,
			cmd:            cmd,
			cmdStderr:      &stderrBuf,
			closeCh:        make(chan struct{}),
			retryCh:        make(chan struct{}, 1),
			doneCh:         make(chan struct{}),
		}
		go sess.supervise()
		return sess, nil
	case <-timer.C:
		killAndWait()
		if msg := strings.TrimSpace(stderrBuf.String()); msg != "" {
			return nil, fmt.Errorf("timed out waiting for AYAZ_URL after %s: %s", timeout, msg)
		}
		return nil, fmt.Errorf("timed out waiting for AYAZ_URL after %s", timeout)
	case <-ctx.Done():
		killAndWait()
		return nil, ctx.Err()
	}
}

type cappedBuffer struct {
	max int // 0 = maxStderrCapture
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *cappedBuffer) Write(p []byte) (int, error) {
	if b == nil {
		return len(p), nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	limit := b.max
	if limit <= 0 {
		limit = maxStderrCapture
	}
	if rem := limit - b.buf.Len(); rem > 0 {
		if len(p) > rem {
			_, _ = b.buf.Write(p[:rem])
		} else {
			_, _ = b.buf.Write(p)
		}
	}
	return len(p), nil
}

func (b *cappedBuffer) String() string {
	if b == nil {
		return ""
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return strings.TrimSpace(b.buf.String())
}

func runSSH(ctx context.Context, host string, args ...string) (string, error) {
	if err := validateHost(host); err != nil {
		return "", err
	}
	fullArgs := append([]string{"--", host}, args...)
	cmd := exec.CommandContext(ctx, "ssh", fullArgs...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg != "" {
			return "", fmt.Errorf("ssh %s failed: %w: %s", strings.Join(args, " "), err, errMsg)
		}
		return "", fmt.Errorf("ssh %s failed: %w", strings.Join(args, " "), err)
	}
	return stdout.String(), nil
}

func fetchSHA256(ctx context.Context, client *http.Client, shaURL string) (string, error) {
	b, err := fetchBytes(ctx, client, shaURL)
	if err != nil {
		return "", err
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return "", fmt.Errorf("empty sha256 file at %s", shaURL)
	}
	return fields[0], nil
}

func fetchBytes(ctx context.Context, client *http.Client, rawURL string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: status %d", rawURL, resp.StatusCode)
	}
	return io.ReadAll(resp.Body)
}

func extractServerBinary(archive []byte) ([]byte, error) {
	gz, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return nil, err
	}
	defer func() { _ = gz.Close() }()
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		if hdr.Typeflag == tar.TypeReg && (filepath.Base(hdr.Name) == "ayaz-server" || strings.HasPrefix(filepath.Base(hdr.Name), "ayaz-server")) {
			return io.ReadAll(tr)
		}
	}
	return nil, errors.New("ayaz-server binary not found in archive")
}

// shellQuotePath quotes s for POSIX sh while preserving a leading "~/" or "~" for tilde expansion.
func shellQuotePath(s string) string {
	if s == "~" {
		return "~"
	}
	if strings.HasPrefix(s, "~/") {
		return "~/" + shellQuote(s[2:])
	}
	return shellQuote(s)
}

func buildRemoteStartCmd(remoteBin, workspace string) string {
	qBin := shellQuotePath(remoteBin)
	qWS := shellQuotePath(workspace)
	return fmt.Sprintf(
		`mkdir -p ~/.cache/ayaz && log=~/.cache/ayaz/server.log && : >"$log" && `+
			`if command -v setsid >/dev/null 2>&1; then setsid %s --workspace %s </dev/null >"$log" 2>&1 & `+
			`else nohup %s --workspace %s </dev/null >"$log" 2>&1 & fi && `+
			`pid=$! && i=0 && line="" && `+
			`while [ "$i" -lt 100 ]; do `+
			`line=$(grep '^AYAZ_URL=' "$log" 2>/dev/null | head -n1); `+
			`if [ -n "$line" ]; then printf '%%s\n' "$line"; break; fi; `+
			`if ! kill -0 "$pid" 2>/dev/null; then `+
			`line=$(grep '^AYAZ_URL=' "$log" 2>/dev/null | head -n1); `+
			`if [ -n "$line" ]; then printf '%%s\n' "$line"; break; fi; `+
			`cat "$log" >&2; exit 1; fi; `+
			`i=$((i + 1)); sleep 0.1; done && `+
			`if [ -z "$line" ]; then kill "$pid" 2>/dev/null; cat "$log" >&2; exit 1; fi && `+
			`wait "$pid"`,
		qBin, qWS, qBin, qWS,
	)
}

func freePort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

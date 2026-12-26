package devcontainer

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestConfigsAndHash(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, ".devcontainer/devcontainer.json"), "{}")
	write(t, filepath.Join(dir, ".devcontainer/go/devcontainer.json"), "{}")
	write(t, filepath.Join(dir, ".devcontainer.json"), "{}")
	if got := strings.Join(Configs(dir), " "); got != ".devcontainer/devcontainer.json .devcontainer.json .devcontainer/go/devcontainer.json" {
		t.Fatal(got)
	}
	// Glob metacharacters in the project folder name must not break discovery.
	globDir := filepath.Join(t.TempDir(), "proj[1]")
	write(t, filepath.Join(globDir, ".devcontainer/devcontainer.json"), "{}")
	write(t, filepath.Join(globDir, ".devcontainer.json"), "{}")
	write(t, filepath.Join(globDir, ".devcontainer/sub/devcontainer.json"), "{}")
	wantGlob := []string{
		".devcontainer/devcontainer.json",
		".devcontainer.json",
		".devcontainer/sub/devcontainer.json",
	}
	if got := Configs(globDir); !slices.Equal(got, wantGlob) {
		t.Fatalf("Configs(%q) = %v, want %v", globDir, got, wantGlob)
	}
	// a fake CLI that answers read-configuration with a Dockerfile outside .devcontainer and refuses anything else
	bin := t.TempDir()
	write(t, filepath.Join(bin, "docker"), "#!/bin/sh\nexit 1\n")
	write(t, filepath.Join(bin, "devcontainer"), `#!/bin/sh
[ "$1" = read-configuration ] || { echo ran >"`+dir+`/ran"; exit 1; }
echo '{"configuration":{"initializeCommand":"echo hi","build":{"dockerfile":"../Dockerfile"}}}'
`)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	write(t, filepath.Join(dir, "Dockerfile"), "FROM a")
	inspect := func() Plan {
		t.Helper()
		p, err := Inspect(context.Background(), dir, ".devcontainer/devcontainer.json")
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	first := inspect()
	if !strings.Contains(strings.Join(first.Lines, "\n"), `initializeCommand: "echo hi"`) {
		t.Fatal(first.Lines)
	}
	write(t, filepath.Join(dir, "Dockerfile"), "FROM b")
	if inspect().Hash == first.Hash {
		t.Fatal("a changed Dockerfile keeps the consent")
	}
	if _, err := os.Stat(filepath.Join(dir, "ran")); err == nil {
		t.Fatal("inspecting ran more than read-configuration")
	}
	if _, err := Inspect(context.Background(), dir, "../x.json"); err == nil {
		t.Fatal("a config outside the list was read")
	}
}

func TestProxy(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		c, _ := l.Accept()
		b := make([]byte, 4)
		_, _ = io.ReadFull(c, b)
		_, _ = c.Write(append([]byte("got "), b...))
		_ = c.Close()
	}()
	var out strings.Builder
	if err := Proxy(l.Addr().String(), strings.NewReader("ping"), &out); err != nil || out.String() != "got ping" {
		t.Fatal(out.String(), err)
	}
}

// Against real Docker and the real CLI: AYAZ_DOCKER_TEST=<linux server binary> go test -run Docker ./internal/devcontainer
func TestDocker(t *testing.T) {
	binary := os.Getenv("AYAZ_DOCKER_TEST")
	if binary == "" {
		t.Skip("AYAZ_DOCKER_TEST is not set")
	}
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	// Alpine without bash, a user that is not root, and a variable only remoteEnv sets
	write(t, filepath.Join(dir, ".devcontainer/devcontainer.json"), `{
		"build": {"dockerfile": "Dockerfile"}, "remoteUser": "dev", "remoteEnv": {"AYAZ_MARK": "yes"}, "forwardPorts": [8099]
	}`)
	write(t, filepath.Join(dir, ".devcontainer/Dockerfile"), "FROM alpine:3\nRUN adduser -D -u 1000 dev\n")
	write(t, filepath.Join(dir, "hello.txt"), "hi")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	o := Options{Dir: dir, Config: ".devcontainer/devcontainer.json", Log: os.Stderr, Binary: binary}
	o.Server.Version = "test"
	s, err := Start(ctx, o)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := dockerExecHost(ctx, t, "ps", "-q", "--filter", "label=devcontainer.local_folder="+dir)
	t.Cleanup(func() { _, _ = dockerExecHost(context.Background(), t, "rm", "-f", id) })

	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 20 * time.Second}
	for i := range 5 {
		res, err := client.Get(s.LocalURL)
		if err != nil {
			t.Fatal(i, err)
		}
		body, _ := io.ReadAll(res.Body)
		_ = res.Body.Close()
		if res.StatusCode != http.StatusOK || !strings.Contains(string(body), "<div id=") {
			t.Fatalf("page through the tunnel: %d %.200s", res.StatusCode, body)
		}
	}
	// a "dev server" in the container, reached on the same port here
	if _, err := dockerExec(ctx, nil, "-d", "-u", "dev", id, "sh", "-c", `while true; do printf 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok' | nc -l -p 8099; done`); err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Second)
	res, err := (&http.Client{Timeout: 20 * time.Second}).Get("http://127.0.0.1:8099/")
	if err != nil || res.StatusCode != http.StatusOK {
		t.Fatal("forwarded port: ", s.Warnings, err)
	}
	_ = res.Body.Close()
	processes := func() string {
		out, err := dockerExec(ctx, nil, id, "ps", "-o", "user,args")
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	if p := processes(); !strings.Contains(p, "dev      /home/dev/.cache/ayaz/server-test --workspace") {
		t.Fatal("server is not running as the remote user:\n" + p)
	}
	env, err := dockerExec(ctx, nil, "-u", "dev", id, "sh", "-c", `for p in /proc/[0-9]*; do grep -qa "server-test" $p/cmdline 2>/dev/null && tr '\0' '\n' <$p/environ 2>/dev/null | grep AYAZ_MARK; done; true`)
	if err != nil || !strings.Contains(env, "AYAZ_MARK=yes") {
		t.Fatal("remoteEnv did not reach the server: ", env, err)
	}
	_ = s.Close()
	time.Sleep(3 * time.Second)
	if p := processes(); strings.Contains(p, "server-test") {
		t.Fatal("still running after Close:\n" + p)
	}
}

func dockerExecHost(ctx context.Context, t *testing.T, args ...string) (string, error) {
	t.Helper()
	out, err := proc.ToolContext(ctx, "docker", args...).Output()
	return strings.TrimSpace(string(out)), err
}

func TestWrapHidesNothing(t *testing.T) {
	rows := wrap("x: " + strings.Repeat("a", 200) + "\u202e")
	joined := rows[0]
	for _, r := range rows[1:] {
		joined += strings.TrimPrefix(r, "    ")
	}
	if len(rows) < 3 || joined != "x: "+strings.Repeat("a", 200)+"\ufffd" {
		t.Fatal(rows)
	}
}

func TestReferencedAndHashEdgeCases(t *testing.T) {
	dir := t.TempDir()
	cfg := ".devcontainer/devcontainer.json"
	write(t, filepath.Join(dir, cfg), "{}")

	// "dockerFile": null must not add "" (which would make hashFiles read the directory)
	parsedNull := map[string]json.RawMessage{"dockerFile": json.RawMessage("null")}
	if got := referenced(parsedNull); len(got) != 0 {
		t.Fatalf("expected no refs for null dockerFile, got %v", got)
	}
	if _, err := hashFiles(dir, cfg, parsedNull); err != nil {
		t.Fatalf("hashFiles failed on null dockerFile: %v", err)
	}

	// absolute ref paths must be hashed at their real location
	absFile := filepath.Join(t.TempDir(), "compose.yml")
	write(t, absFile, "services: {a: {}}")
	parsedAbs := map[string]json.RawMessage{"dockerComposeFile": json.RawMessage(`"` + filepath.ToSlash(absFile) + `"`)}
	h1, err := hashFiles(dir, cfg, parsedAbs)
	if err != nil {
		t.Fatalf("hashFiles abs first: %v", err)
	}
	write(t, absFile, "services: {b: {}}")
	h2, err := hashFiles(dir, cfg, parsedAbs)
	if err != nil {
		t.Fatalf("hashFiles abs second: %v", err)
	}
	if h1 == h2 {
		t.Fatal("changing an absolute referenced file did not change the hash")
	}

	// non-regular file (FIFO / symlink to /dev/null) must be rejected
	symlink := filepath.Join(dir, ".devcontainer", "bad-link")
	if err := os.Symlink("/dev/null", symlink); err == nil {
		if _, err := hashFiles(dir, cfg, parsedNull); err == nil {
			t.Fatal("expected hashFiles to reject non-regular symlink target")
		}
		_ = os.Remove(symlink)
	}
}

func TestParseForwardPorts(t *testing.T) {
	got := parseForwardPorts([]any{float64(3000), float64(0), float64(-1), float64(70000), float64(3000.5), "8080", "db:5432"})
	want := []string{"localhost:3000", "0", "-1", "70000", "3000.5", "localhost:8080", "db:5432"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

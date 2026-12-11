//go:build !windows

package acp

import (
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// The key of the environment is removed for an agent that signs in with its account, and replaced for one that gets
// the key from the keychain.
func TestStartWithEnvironment(t *testing.T) {
	// the login shell must not read the real profile
	t.Setenv("HOME", t.TempDir())
	t.Setenv("ANTHROPIC_API_KEY", "from-the-environment")
	t.Setenv("ANTHROPIC_AUTH_TOKEN", "a-token")
	cases := []struct {
		name string
		o    Options
		want string
	}{
		{"untouched", Options{}, `{"key":"from-the-environment","token":"a-token"}`},
		{"unset", Options{Unset: []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"}}, `{"key":"","token":""}`},
		{"replaced", Options{Env: []string{"ANTHROPIC_API_KEY=from-the-keychain"}, Unset: []string{"ANTHROPIC_AUTH_TOKEN"}}, `{"key":"from-the-keychain","token":""}`},
	}
	for _, c := range cases {
		a, err := StartWith(t.TempDir(), "/bin/sh", `sh -c 'echo "{\"key\":\"$ANTHROPIC_API_KEY\",\"token\":\"$ANTHROPIC_AUTH_TOKEN\"}"'`, c.o)
		if err != nil {
			t.Fatal(c.name, err)
		}
		line, err := a.Recv()
		a.Close()
		if err != nil || string(line) != c.want {
			t.Fatalf("%s: got %q (%v), want %q", c.name, line, err, c.want)
		}
	}
}

type lockedBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// A profile that turns tracing on must not print the key into the log.
func TestTheProfileTracingDoesNotPrintTheKey(t *testing.T) {
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, ".profile"), []byte("set -x\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	logs := &lockedBuffer{}
	log.SetOutput(logs)
	defer log.SetOutput(os.Stderr)
	a, err := StartWith(home, "/bin/sh", `sh -c 'echo ok; echo done >&2'`,
		Options{Env: []string{"ANTHROPIC_API_KEY=from-the-keychain"}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if line, err := a.Recv(); err != nil || string(line) != "ok" {
		t.Fatalf("got %q (%v)", line, err)
	}
	// the agent's last line on stderr means the drain got past the exports
	for end := time.Now().Add(2 * time.Second); !strings.Contains(logs.String(), "done") && time.Now().Before(end); {
		time.Sleep(10 * time.Millisecond)
	}
	if got := logs.String(); !strings.Contains(got, "done") {
		t.Fatalf("stderr was not read: %q", got)
	} else if strings.Contains(got, "from-the-keychain") {
		t.Fatalf("the key reached the log: %q", got)
	}
}

// Fish has no `set +x`: a config.fish with tracing on must not print the key either.
func TestFishTracingDoesNotPrintTheKey(t *testing.T) {
	fish, err := exec.LookPath("fish")
	if err != nil {
		t.Skip("fish is not installed")
	}
	// fish_trace exists since 3.1; an older fish reads the config below without tracing, and the fixture check would fail.
	if !fishHasTracing(fish) {
		t.Skip("fish older than 3.1 has no fish_trace")
	}
	home := t.TempDir()
	config := filepath.Join(home, ".config", "fish")
	if err := os.MkdirAll(config, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(config, "config.fish"), []byte("set -g fish_trace 1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	// fish reads its config from XDG_CONFIG_HOME when that is set; pin it to the temporary home.
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	logs := &lockedBuffer{}
	log.SetOutput(logs)
	defer log.SetOutput(os.Stderr)
	a, err := StartWith(home, fish, `sh -c 'echo ok; echo done >&2'`,
		Options{Env: []string{"ANTHROPIC_API_KEY=from-the-keychain"}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if line, err := a.Recv(); err != nil || string(line) != "ok" {
		t.Fatalf("got %q (%v)", line, err)
	}
	for end := time.Now().Add(2 * time.Second); !strings.Contains(logs.String(), "done") && time.Now().Before(end); {
		time.Sleep(10 * time.Millisecond)
	}
	if got := logs.String(); !strings.Contains(got, "done") {
		t.Fatalf("stderr was not read: %q", got)
	} else if strings.Contains(got, "from-the-keychain") {
		t.Fatalf("the key reached the log: %q", got)
	}
	// The config.fish above must have run, or this test would pass without testing the suppression.
	if got := logs.String(); !strings.Contains(got, "set -g fish_trace") {
		t.Fatalf("the fish tracing fixture did not run: %q", got)
	}
}

// fishHasTracing reports whether the fish binary knows fish_trace, which arrived in 3.1.
func fishHasTracing(bin string) bool {
	out, err := exec.Command(bin, "--version").Output()
	if err != nil {
		return true // not being able to ask is no reason to skip the check
	}
	m := regexp.MustCompile(`(\d+)\.(\d+)`).FindStringSubmatch(string(out))
	if m == nil {
		return true
	}
	major, _ := strconv.Atoi(m[1])
	minor, _ := strconv.Atoi(m[2])
	return major > 3 || (major == 3 && minor >= 1)
}

// A key exported by the login profile must not win over the one given to the agent.
func TestEnvironmentBeatsTheLoginProfile(t *testing.T) {
	home := t.TempDir()
	profile := "export ANTHROPIC_API_KEY=from-the-profile\n"
	if err := os.WriteFile(filepath.Join(home, ".profile"), []byte(profile), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	a, err := StartWith(home, "/bin/sh", `sh -c 'echo "$ANTHROPIC_API_KEY|$AYAZ_AGENT_ANTHROPIC_API_KEY"'`,
		Options{Env: []string{"ANTHROPIC_API_KEY=from-the-keychain"}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	if line, err := a.Recv(); err != nil || string(line) != "from-the-keychain|" {
		t.Fatalf("got %q (%v)", line, err)
	}
}

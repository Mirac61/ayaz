//go:build !windows

package acp

import (
	"os"
	"path/filepath"
	"testing"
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

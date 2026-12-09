//go:build !windows

package acp

import "testing"

// The key of the environment is removed for an agent that signs in with its account, and replaced for one that gets
// the key from the keychain.
func TestStartWithEnvironment(t *testing.T) {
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

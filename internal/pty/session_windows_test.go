package pty

import (
	"strings"
	"testing"
	"time"
)

func TestStartEnvWindows(t *testing.T) {
	t.Setenv("AYAZ_KEPT", "kept")
	t.Setenv("AYAZ_GONE", "gone")
	value := "set"
	// the names ignore case: ayaz_gone removes AYAZ_GONE
	s, err := StartEnv(t.TempDir(), 200, 30, map[string]*string{"AYAZ_NEW": &value, "ayaz_gone": nil},
		"cmd.exe", "/c", "echo [%AYAZ_KEPT%][%AYAZ_NEW%][%AYAZ_GONE%]")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var out strings.Builder
	// an unset variable stays as written
	const want = "[kept][set][%AYAZ_GONE%]"
	// one call: each Output reads the console on its own
	ch := s.Output()
	timeout := time.After(10 * time.Second)
	for !strings.Contains(out.String(), want) {
		select {
		case b, ok := <-ch:
			if !ok {
				t.Fatalf("shell ended: %q", out.String())
			}
			out.Write(b)
		case <-timeout:
			t.Fatalf("no output: %q", out.String())
		}
	}
}

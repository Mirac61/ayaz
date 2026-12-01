package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBackground(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	var c ConfigService
	src := t.TempDir()
	write := func(name, text string) string {
		p := filepath.Join(src, name)
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	want := func(prefix string) {
		t.Helper()
		got, err := c.Background()
		if err != nil || !strings.HasPrefix(got, prefix) || (prefix == "") != (got == "") {
			t.Fatalf("Background() = %q, %v; want %q", got, err, prefix)
		}
	}
	want("")
	if err := setBackground(write("a.PNG", "one")); err != nil {
		t.Fatal(err)
	}
	want("data:image/png;base64,")
	if setBackground(write("secret.txt", "no")) == nil {
		t.Fatal("a text file was accepted")
	}
	want("data:image/png;base64,") // a refused file keeps the old picture
	if err := setBackground(write("b.jpg", "two")); err != nil {
		t.Fatal(err)
	}
	want("data:image/jpeg;base64,")
	if err := c.RemoveBackground(); err != nil {
		t.Fatal(err)
	}
	want("")
}

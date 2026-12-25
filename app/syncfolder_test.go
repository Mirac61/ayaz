package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSyncFolder(t *testing.T) {
	local, synced := t.TempDir(), t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", local)
	write := func(dir, name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	read := func(name string) string {
		t.Helper()
		s, err := readConfig(name)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	write(local, "settings.json", "local settings")
	write(local, "keymap.json", "local keys")
	write(synced, "settings.json", "synced settings")

	write(local, "trust.json", "local only")
	write(synced, "trust.json", "from the folder")

	c := ConfigService{}
	if err := c.SetSyncFolder("relative"); err == nil {
		t.Fatal("a relative path was taken")
	}
	if err := c.SetSyncFolder(synced); err != nil {
		t.Fatal(err)
	}
	if got := read("settings.json"); got != "synced settings" {
		t.Fatalf("the folder's file does not win: %q", got)
	}
	if got := read("trust.json"); got != "local only" {
		t.Fatalf("another file was read from the sync folder: %q", got)
	}
	if b, _ := os.ReadFile(filepath.Join(synced, "keymap.json")); string(b) != "local keys" {
		t.Fatalf("a missing file was not copied: %q", b)
	}
	if err := os.RemoveAll(synced); err != nil {
		t.Fatal(err)
	}
	if got := read("settings.json"); got != "local settings" {
		t.Fatalf("a missing folder does not fall back: %q", got)
	}
	if err := c.SetSyncFolder(""); err != nil {
		t.Fatal(err)
	}
	if got, _ := c.SyncFolder(); got != "" {
		t.Fatalf("still synced: %q", got)
	}
}

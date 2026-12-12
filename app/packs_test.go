package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// packs under AYAZ_CONFIG_DIR, the folder configDir() already honours.
func packDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	return dir
}

func writePack(t *testing.T, dir, id, body string) {
	t.Helper()
	p := filepath.Join(dir, "themes", id)
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
	if body != "" {
		if err := os.WriteFile(filepath.Join(p, "theme.json"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestThemePacksList(t *testing.T) {
	dir := packDir(t)
	writePack(t, dir, "frost", `{"id":"frost","name":"Frost","version":"1.0.0","author":"Mirac61","description":"cold","extends":"nord","ui":{"bg0":"#0b0f14"}}`)
	writePack(t, dir, "broken", `{"id":"broken",`)
	writePack(t, dir, "elsewhere", `{"id":"other","name":"Other"}`)
	writePack(t, dir, "nofile", "")
	writePack(t, dir, "Bad ID", `{"id":"Bad ID"}`) // not an id: ignored, like a stray file
	if err := os.WriteFile(filepath.Join(dir, "themes", "README.md"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	packs, err := ConfigService{}.ThemePacks()
	if err != nil {
		t.Fatal(err)
	}
	if len(packs) != 4 {
		t.Fatalf("ThemePacks = %d packs; want 4 (frost, broken, elsewhere, nofile): %+v", len(packs), packs)
	}
	byID := map[string]ThemePack{}
	for _, p := range packs {
		byID[p.ID] = p
	}
	if p := byID["frost"]; p.Problem != "" || p.Name != "Frost" || p.Version != "1.0.0" || p.Author != "Mirac61" || p.JSON == "" {
		t.Fatalf("frost = %+v", p)
	}
	for _, id := range []string{"broken", "elsewhere", "nofile"} {
		p := byID[id]
		if p.Problem == "" {
			t.Fatalf("%s = %+v; want a Problem", id, p)
		}
	}
	if byID["nofile"].JSON != "" {
		t.Fatalf("nofile carries JSON: %+v", byID["nofile"])
	}
	for _, id := range []string{"broken", "elsewhere"} {
		if byID[id].JSON == "" {
			t.Fatalf("%s should carry the file it read: %+v", id, byID[id])
		}
	}
}

func TestThemePacksWithoutFolder(t *testing.T) {
	packDir(t)
	packs, err := ConfigService{}.ThemePacks()
	if err != nil {
		t.Fatal(err)
	}
	if packs == nil || len(packs) != 0 {
		t.Fatalf("ThemePacks without a themes folder = %v; want an empty list, not nil", packs)
	}
}

func TestRemoveThemePack(t *testing.T) {
	dir := packDir(t)
	writePack(t, dir, "frost", `{"id":"frost"}`)
	writePack(t, dir, "keep", `{"id":"keep"}`)
	outside := filepath.Join(dir, "outside")
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := (ConfigService{}).RemoveThemePack("frost"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "themes", "frost")); !os.IsNotExist(err) {
		t.Fatalf("frost still there: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "themes", "keep")); err != nil {
		t.Fatalf("keep is gone: %v", err)
	}

	// Not an id: no separator, no dot, so nothing outside the themes folder can be named.
	for _, bad := range []string{"../outside", "a/b", ".", "", strings.Repeat("a", 33)} {
		if err := (ConfigService{}).RemoveThemePack(bad); err == nil {
			t.Fatalf("RemoveThemePack(%q) = nil; want an error", bad)
		}
	}
	if _, err := os.Stat(outside); err != nil {
		t.Fatalf("the folder outside themes was touched: %v", err)
	}
	// A pack that is already gone is not an error.
	if err := (ConfigService{}).RemoveThemePack("frost"); err != nil {
		t.Fatal(err)
	}
}

func TestRemoveThemePackKeepsPackWhenBackgroundCleanupFails(t *testing.T) {
	dir := packDir(t)
	writePack(t, dir, "frost", `{"id":"frost"}`)
	background := filepath.Join(dir, "theme-backgrounds", "frost.png")
	if err := os.MkdirAll(filepath.Join(background, "child"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(background, "child", "image"), []byte("blocked"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := (ConfigService{}).RemoveThemePack("frost"); err == nil {
		t.Fatal("RemoveThemePack with an unremovable background = nil; want an error")
	}
	packFolder := filepath.Join(dir, "themes", "frost")
	if _, err := os.Stat(packFolder); err != nil {
		t.Fatalf("pack was deleted despite background cleanup failure: %v", err)
	}

	// Once the cleanup failure is resolved, the same removal can be retried.
	if err := os.RemoveAll(background); err != nil {
		t.Fatal(err)
	}
	if err := (ConfigService{}).RemoveThemePack("frost"); err != nil {
		t.Fatalf("retry RemoveThemePack: %v", err)
	}
	if _, err := os.Stat(packFolder); !os.IsNotExist(err) {
		t.Fatalf("pack folder remains after retry: %v", err)
	}
}

// A symlinked themes folder still only loses the pack, not what the link points at.
func TestRemoveThemePackThroughLinkedFolder(t *testing.T) {
	dir := packDir(t)
	target := t.TempDir()
	if err := os.WriteFile(filepath.Join(target, "note"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(target, "frost")
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "themes"), 0o755); err != nil {
		t.Fatal(err)
	}
	// themes -> target
	if err := os.Remove(filepath.Join(dir, "themes")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, "themes")); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}

	if err := (ConfigService{}).RemoveThemePack("frost"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(p); !os.IsNotExist(err) {
		t.Fatalf("frost in the linked folder is still there: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "note")); err != nil {
		t.Fatalf("the link's other content is gone: %v", err)
	}
}

// A pack folder behind a symlink is listed like a real one; a broken link is a problem, not a silent miss.
func TestThemePacksLinkedPackFolder(t *testing.T) {
	dir := packDir(t)
	if err := os.MkdirAll(filepath.Join(dir, "themes"), 0o755); err != nil {
		t.Fatal(err)
	}
	target := t.TempDir()
	p := filepath.Join(target, "frost")
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
	body := `{"id":"frost","name":"Frost","extends":"nord","ui":{"bg0":"#0b0f14"}}`
	if err := os.WriteFile(filepath.Join(p, "theme.json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(p, filepath.Join(dir, "themes", "frost")); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}
	if err := os.Symlink(filepath.Join(target, "gone"), filepath.Join(dir, "themes", "gone")); err != nil {
		t.Fatal(err)
	}

	packs, err := ConfigService{}.ThemePacks()
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]ThemePack{}
	for _, p := range packs {
		byID[p.ID] = p
	}
	if p := byID["frost"]; p.Problem != "" || p.Name != "Frost" || p.JSON != body {
		t.Fatalf("linked frost = %+v; want the file it points at", p)
	}
	if p := byID["gone"]; p.Problem == "" {
		t.Fatalf("broken link = %+v; want a Problem", p)
	}

	// Removing the linked pack takes the link, not the folder it points at.
	if err := (ConfigService{}).RemoveThemePack("frost"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(p, "theme.json")); err != nil {
		t.Fatalf("the link target lost its file: %v", err)
	}
}

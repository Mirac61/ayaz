package app

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestThemeBackgroundStore(t *testing.T) {
	dir := packDir(t)
	src := filepath.Join(t.TempDir(), "wave.png")
	if err := os.WriteFile(src, []byte("not really a png, but the browser decides"), 0o644); err != nil {
		t.Fatal(err)
	}

	data, err := (ConfigService{}).ThemeBackground("nord")
	if err != nil || data != "" {
		t.Fatalf("ThemeBackground before a picture = %q, %v; want empty", data, err)
	}

	if err := setThemeBackground("nord", src); err != nil {
		t.Fatal(err)
	}
	data, err = (ConfigService{}).ThemeBackground("nord")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(data, "data:image/png;base64,") {
		t.Fatalf("ThemeBackground = %.40q; want a PNG data URL", data)
	}
	if _, err := os.Stat(filepath.Join(dir, "theme-backgrounds", "nord.png")); err != nil {
		t.Fatalf("picture not stored per theme: %v", err)
	}

	// A JPEG replaces the PNG instead of leaving both.
	src2 := filepath.Join(t.TempDir(), "wave.jpg")
	if err := os.WriteFile(src2, []byte("jpeg"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := setThemeBackground("nord", src2); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "theme-backgrounds", "nord.png")); !os.IsNotExist(err) {
		t.Fatalf("old PNG still there: %v", err)
	}
	if data, _ := (ConfigService{}).ThemeBackground("nord"); !strings.HasPrefix(data, "data:image/jpeg;base64,") {
		t.Fatalf("ThemeBackground = %.30q; want JPEG", data)
	}

	if err := (ConfigService{}).RemoveThemeBackground("nord"); err != nil {
		t.Fatal(err)
	}
	if data, _ := (ConfigService{}).ThemeBackground("nord"); data != "" {
		t.Fatalf("ThemeBackground after remove = %.30q; want empty", data)
	}

	// Settings-defined names are arbitrary, but separators and dots are never used as path components.
	for _, name := range []string{"my_theme", "../nord", "a/b", "."} {
		if err := setThemeBackground(name, src); err != nil {
			t.Fatalf("setThemeBackground(%q): %v", name, err)
		}
		key, err := themeBackgroundKey(name)
		if err != nil {
			t.Fatal(err)
		}
		root := filepath.Join(dir, "theme-backgrounds")
		path := filepath.Join(root, key+".png")
		rel, err := filepath.Rel(root, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			t.Fatalf("theme name %q escaped its storage directory through key %q", name, key)
		}
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("picture for %q not stored at confined path %q: %v", name, path, err)
		}
		if data, err := (ConfigService{}).ThemeBackground(name); err != nil || data == "" {
			t.Fatalf("ThemeBackground(%q) = %q, %v; want stored picture", name, data, err)
		}
		if err := (ConfigService{}).RemoveThemeBackground(name); err != nil {
			t.Fatalf("RemoveThemeBackground(%q): %v", name, err)
		}
	}
	if _, err := (ConfigService{}).ThemeBackground(""); err == nil {
		t.Fatal("ThemeBackground(\"\") = nil; want an error")
	}
}

func TestThemeBackgroundAtomicReplaceAndRemove(t *testing.T) {
	dir := packDir(t)
	src := t.TempDir()
	png := func(name, text string) string {
		p := filepath.Join(src, name)
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	second := base64.StdEncoding.EncodeToString([]byte("second"))

	// Same extension PNG → PNG: the new picture fully replaces the old, and no temp file is left behind.
	if err := setThemeBackground("nord", png("a.png", "first")); err != nil {
		t.Fatal(err)
	}
	if err := setThemeBackground("nord", png("b.png", "second")); err != nil {
		t.Fatal(err)
	}
	if data, err := (ConfigService{}).ThemeBackground("nord"); err != nil || !strings.HasSuffix(data, second) {
		t.Fatalf("ThemeBackground = %q, %v; want the second picture", data, err)
	}
	entries, err := os.ReadDir(filepath.Join(dir, "theme-backgrounds"))
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".tmp-") {
			t.Fatalf("temp file left behind: %s", e.Name())
		}
	}

	// A refused picture leaves the old one in place.
	if err := setThemeBackground("nord", png("note.txt", "no")); err == nil {
		t.Fatal("a text file was accepted")
	}
	if data, _ := (ConfigService{}).ThemeBackground("nord"); !strings.HasSuffix(data, second) {
		t.Fatalf("a refused write changed the picture: %q", data)
	}

	// Removing the pack drops its picture too.
	packFolder := filepath.Join(dir, "themes", "nord")
	if err := os.MkdirAll(packFolder, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(packFolder, "theme.json"), []byte(`{"id":"nord","extends":"nord"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := (ConfigService{}).RemoveThemePack("nord"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(packFolder); !os.IsNotExist(err) {
		t.Fatalf("pack folder still there: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "theme-backgrounds", "nord.png")); !os.IsNotExist(err) {
		t.Fatalf("picture still there after pack removal: %v", err)
	}
}

func TestThemeBackgroundLimitsAndOrder(t *testing.T) {
	dir := packDir(t)
	root := filepath.Join(dir, "theme-backgrounds")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}

	// A non-image extension is refused.
	txt := filepath.Join(t.TempDir(), "x.txt")
	if err := os.WriteFile(txt, []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := setThemeBackground("nord", txt); err == nil {
		t.Fatal("a .txt was accepted")
	}

	// Two extensions present: the fixed order picks PNG, reproducibly.
	if err := os.WriteFile(filepath.Join(root, "nord.jpg"), []byte("jpeg"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "nord.png"), []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	if data, err := (ConfigService{}).ThemeBackground("nord"); err != nil || !strings.HasPrefix(data, "data:image/png;base64,") {
		t.Fatalf("ThemeBackground with two extensions = %q, %v; want PNG", data, err)
	}

	// An oversized source is refused before it is read.
	big := sparse(t, filepath.Join(t.TempDir(), "big.png"), maxBackground+1)
	if err := setThemeBackground("nord", big); err == nil {
		t.Fatal("an oversized picture was accepted")
	}

	// An oversized file already on disk is reported on read, not base64-encoded into the WebView.
	sparse(t, filepath.Join(root, "nord.png"), maxBackground+1)
	if _, err := (ConfigService{}).ThemeBackground("nord"); err == nil {
		t.Fatal("an oversized stored picture was read without error")
	}
}

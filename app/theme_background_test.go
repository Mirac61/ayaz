package app

import (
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

	// No separators, no dots: a theme name cannot leave its folder.
	for _, bad := range []string{"../nord", "a/b", ".", ""} {
		if _, err := (ConfigService{}).ThemeBackground(bad); err == nil {
			t.Fatalf("ThemeBackground(%q) = nil; want an error", bad)
		}
		if err := setThemeBackground(bad, src); err != nil {
			continue // the dialog path checks the id; the helper is only called with a checked one
		}
		t.Fatalf("setThemeBackground(%q) wrote a picture", bad)
	}
}

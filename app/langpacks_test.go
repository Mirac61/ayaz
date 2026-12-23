package app

import (
	"path/filepath"
	"strings"
	"testing"
)

func testPacks(t *testing.T) {
	t.Helper()
	dir, err := filepath.Abs("testdata")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("AYAZ_CONFIG_DIR", dir)
}

func TestListLanguagePacks(t *testing.T) {
	testPacks(t)
	all, err := listLanguagePacks()
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"python":           "",
		"broken":           "not valid JSON",
		"wrong-id":         "must match the folder name",
		"unknown-field":    "unknown or empty field",
		"unknown-platform": "unknown or empty field",
		"case-twin":        "unknown or empty field",
		"newline":          "control or invisible",
		"bidi":             "control or invisible",
		"blank-command":    "a server needs",
		"debugger":         "unknown debugger",
		"tests":            "unknown tests",
		"no-version":       "are required",
		"bad-extension":    "lower case",
		"empty-formatter":  "a formatter needs",
	}
	if len(all) != len(want) {
		t.Fatalf("got %d packs, want %d", len(all), len(want))
	}
	for _, p := range all {
		w, ok := want[p.ID]
		if !ok || (w == "") != (p.Problem == "") || !strings.Contains(p.Problem, w) {
			t.Errorf("%s: problem %q, want %q", p.ID, p.Problem, w)
		}
	}
	if usable := languagePacks(); len(usable) != 1 || usable[0].ID != "python" {
		t.Errorf("usable: %+v", usable)
	}
}

func TestLanguagePacksWithoutFolder(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	all, err := listLanguagePacks()
	if err != nil || len(all) != 0 {
		t.Fatalf("got %+v %v", all, err)
	}
}

func TestLanguagePackPrecedence(t *testing.T) {
	testPacks(t)
	packs := languagePacks()

	if cmd, _ := lookupServer("pyright", nil, packs); cmd != "pack-pyright --stdio" {
		t.Errorf("pack before built-in: %q", cmd)
	}
	user := map[string]string{"pyright": "mine"}
	if cmd, _ := lookupServer("pyright", user, packs); cmd != "mine" {
		t.Errorf("settings before pack: %q", cmd)
	}
	if cmd, _ := lookupServer("gopls", nil, packs); cmd != "gopls" {
		t.Errorf("built-in: %q", cmd)
	}

	const pack = "pack-ruff format --stdin-filename ${file} -"
	for _, c := range []struct{ file, settings, want string }{
		{"a.py", "", pack},
		{"a.PYW", "", pack},
		{"a.py", "{ broken", pack},
		// the pack beats the global formatter: prettier cannot format Python
		{"a.py", `{"formatter": "global"}`, pack},
		{"a.pyw", `{"formatter": "global"}`, pack},
		{"a.ts", `{"formatter": "global"}`, "global"},
		{"a.py", `{"formatter": "global", "languages": {"py": {"formatter": "mine"}}}`, "mine"},
		{"a.lua", `{"formatter": "global"}`, "stylua -"},
		{"a.py", `{"languages": {"py": {"formatter": "mine"}}}`, "mine"},
		{"a.py", `{"languages": {"py": {"formatter": ""}}}`, ""},
		{"a.lua", "", "stylua -"},
	} {
		if got := resolveFormatter(c.file, c.settings, packs); got != c.want {
			t.Errorf("%s %s: got %q, want %q", c.file, c.settings, got, c.want)
		}
	}
}

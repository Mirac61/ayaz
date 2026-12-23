package app

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWatchConfigReportsSavedFiles(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "ayaz") // missing: watchConfig creates it
	ctx := t.Context()
	got := make(chan string, 8)
	if err := watchConfig(ctx, dir, func(f string) { got <- f }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	os.WriteFile(filepath.Join(dir, "other.txt"), []byte("x"), 0o644)
	os.WriteFile(filepath.Join(dir, "keymap.json"), []byte("[]"), 0o644)
	os.WriteFile(filepath.Join(dir, "snippets.json"), []byte("{}"), 0o644)
	seen := map[string]bool{}
	for !seen["keymap.json"] || !seen["snippets.json"] {
		select {
		case f := <-got:
			seen[f] = true
		case <-time.After(2 * time.Second):
			t.Fatalf("changes reported: %v, want keymap.json and snippets.json", seen)
		}
	}
}

func TestFolderCreatesSettingsOnce(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "ayaz")
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	got, err := ConfigService{}.Folder()
	if err != nil || got != dir {
		t.Fatalf("Folder() = %q, %v", got, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "settings.json")); string(b) != string(defaultSettings) {
		t.Fatalf("settings.json = %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "keymap.json")); string(b) != string(defaultKeymap) {
		t.Fatalf("keymap.json = %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "snippets.json")); string(b) != string(defaultSnippets) {
		t.Fatalf("snippets.json = %q", b)
	}
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"fontSize": 14}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := (ConfigService{}).Folder(); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "settings.json")); string(b) != `{"fontSize": 14}` {
		t.Fatalf("Folder overwrote settings.json: %q", b)
	}
}

func TestFolderFillsTheOldEmptySettings(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte("{\n}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := (ConfigService{}).Folder(); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "settings.json")); string(b) != string(defaultSettings) {
		t.Fatalf("settings.json = %q", b)
	}
}

func TestDocsFolderWritesMarkdownOnly(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	got, err := ConfigService{}.DocsFolder(map[string]string{"index.md": "# Docs\n"})
	if err != nil || got != filepath.Join(dir, "docs") {
		t.Fatalf("DocsFolder() = %q, %v", got, err)
	}
	if b, _ := os.ReadFile(filepath.Join(got, "index.md")); string(b) != "# Docs\n" {
		t.Fatalf("index.md = %q", b)
	}
	for _, bad := range []string{"../x.md", "a/b.md", "x.txt"} {
		if _, err := (ConfigService{}).DocsFolder(map[string]string{bad: ""}); err == nil {
			t.Fatalf("DocsFolder accepted %q", bad)
		}
	}
}

func TestAttachmentWritesUnderConfigAndKeepsTheNameClean(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	// "PDF: Übung 1.pdf" as base64
	data := base64.StdEncoding.EncodeToString([]byte("%PDF-1.4"))
	got, err := ConfigService{}.Attachment("../../PDF: Übung 1.pdf", data)
	if err != nil {
		t.Fatalf("Attachment() = %v", err)
	}
	if filepath.Dir(got) != filepath.Join(dir, "attachments") {
		t.Fatalf("Attachment() wrote to %q", got)
	}
	if b, _ := os.ReadFile(got); string(b) != "%PDF-1.4" {
		t.Fatalf("file = %q", b)
	}
	if base := filepath.Base(got); strings.ContainsAny(base, "/\\:") {
		t.Fatalf("Attachment() kept a bad name: %q", base)
	}
	if _, err := (ConfigService{}).Attachment("x.pdf", "not base64"); err == nil {
		t.Fatal("Attachment accepted bad data")
	}
}

func TestSaveSettingsKeepsALinkedFile(t *testing.T) {
	dir, dotfile := t.TempDir(), filepath.Join(t.TempDir(), "settings.json")
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	if err := os.WriteFile(dotfile, []byte(`{"vim": false}`), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dotfile, filepath.Join(dir, "settings.json")); err != nil {
		t.Skip(err)
	}
	if err := (ConfigService{}).SaveSettings(`{"vim": false}`, `{"gitHistory": false}`); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(dotfile)
	if err != nil || string(b) != `{"gitHistory": false}` {
		t.Fatalf("dotfile = %q, %v", b, err)
	}
	if st, err := os.Stat(dotfile); err != nil || st.Mode().Perm() != 0o640 {
		t.Fatalf("mode changed: %v, %v", st.Mode().Perm(), err)
	}
}

func TestSaveSettingsRefusesAStaleWrite(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	file := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(file, []byte(`{"fontSize": 15}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := (ConfigService{}).SaveSettings(`{}`, `{"gitHistory": false}`); err == nil {
		t.Fatal("overwrote a newer settings.json")
	}
	if b, err := os.ReadFile(file); err != nil || string(b) != `{"fontSize": 15}` {
		t.Fatalf("settings.json = %q, %v", b, err)
	}
}

// SaveSettings and WorkspaceService.WriteText take turns, so neither replaces what the other just wrote.
func TestSaveSettingsWaitsForOtherWrites(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AYAZ_CONFIG_DIR", dir)
	file := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(file, []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	textWriteMu.Lock()
	done := make(chan error, 1)
	go func() { done <- (ConfigService{}).SaveSettings(`{}`, `{"gitHistory": false}`) }()
	select {
	case err := <-done:
		textWriteMu.Unlock()
		t.Fatal("did not wait:", err)
	case <-time.After(100 * time.Millisecond):
	}
	err := os.WriteFile(file, []byte(`{"vim": true}`), 0o644)
	textWriteMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err := <-done; err == nil {
		t.Error("the other write was overwritten")
	}
}

func TestReadBase64ReadsAFileAndRefusesAFolder(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "a.png")
	if err := os.WriteFile(file, []byte("png"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := ConfigService{}.ReadBase64(file)
	if err != nil || got != "cG5n" {
		t.Fatalf("ReadBase64() = %q, %v", got, err)
	}
	if _, err := (ConfigService{}).ReadBase64(dir); err == nil {
		t.Fatal("ReadBase64 accepted a folder")
	}
	if _, err := (ConfigService{}).ReadBase64(filepath.Join(dir, "missing")); err == nil {
		t.Fatal("ReadBase64 accepted a missing file")
	}
	// the limit holds on the read itself, so a file that grew past 20 MB is still refused
	big := filepath.Join(dir, "big.png")
	f, err := os.Create(big)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(20<<20 + 1); err != nil {
		t.Skip(err)
	}
	f.Close()
	if _, err := (ConfigService{}).ReadBase64(big); err == nil {
		t.Fatal("ReadBase64 accepted a file over 20 MB")
	}
}

// Two drops of the same name within one second must not overwrite each other.
func TestAttachmentKeepsBothDropsOfOneName(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	first, err := ConfigService{}.Attachment("report.pdf", base64.StdEncoding.EncodeToString([]byte("one")))
	if err != nil {
		t.Fatal(err)
	}
	second, err := ConfigService{}.Attachment("report.pdf", base64.StdEncoding.EncodeToString([]byte("two")))
	if err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatalf("both drops went to %q", first)
	}
	for path, want := range map[string]string{first: "one", second: "two"} {
		if b, err := os.ReadFile(path); err != nil || string(b) != want {
			t.Errorf("%s = %q, %v, want %q", path, b, err, want)
		}
		if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0o600 {
			t.Errorf("%s mode = %v, %v, want 0600", path, st.Mode(), err)
		}
	}
}

func TestHasTool(t *testing.T) {
	var c ConfigService
	if !c.HasTool("go") {
		t.Error("go is on the PATH while the tests run")
	}
	for _, name := range []string{"", "no-such-tool-ayaz", "/bin/sh", "../go", `C:\Windows\cmd.exe`} {
		if c.HasTool(name) {
			t.Errorf("HasTool(%q) = true", name)
		}
	}
}

func TestWriteAgentDocs(t *testing.T) {
	dir := t.TempDir()
	read := func(name string) string {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	write := func(name, text string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	run := func() {
		if err := writeAgentDocs(dir); err != nil {
			t.Fatal(err)
		}
	}

	run()
	doc := read("AGENTS.md")
	if !strings.HasPrefix(doc, agentsMarker) || !strings.Contains(doc, string(defaultKeymap)) || read("CLAUDE.md") != "@AGENTS.md\n" {
		t.Fatalf("first write: %.200q", doc)
	}

	write("AGENTS.md", agentsMarker+"\nold version")
	run()
	if read("AGENTS.md") != doc {
		t.Fatal("Ayaz's own file was not updated")
	}

	write("AGENTS.md", "mine")
	write("CLAUDE.md", "mine too")
	run()
	if read("AGENTS.md") != "mine" || read("CLAUDE.md") != "mine too" {
		t.Fatal("the user's files were overwritten")
	}
}

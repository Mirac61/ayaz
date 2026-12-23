package app

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// publishLanguage puts body into the catalogue as the python pack and returns its file entry.
func publishLanguage(s *catalogServer, srv *httptest.Server, body []byte) PackFile {
	file := s.add(srv, "/languages/python/language.json", body)
	s.index = map[string]any{"version": 1, "languages": []any{map[string]any{
		"id": "python", "name": "Python", "version": "1.0.0", "language": file,
	}}}
	return file
}

func pythonPack(t *testing.T) []byte {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("testdata", "languages", "python", "language.json"))
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func installedPython(t *testing.T) string {
	t.Helper()
	root, err := packsDir("languages")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := os.ReadFile(filepath.Join(root, "python", "language.json"))
	return string(body)
}

func TestLanguagePackInstallsTheShownBytesAndCanBeRemoved(t *testing.T) {
	packDir(t)
	s, srv := newCatalogServer(t)
	body := pythonPack(t)
	publishLanguage(s, srv, body)
	c := ConfigService{}

	catalog, err := c.PackCatalog()
	if err != nil || len(catalog.Languages) != 1 || catalog.Languages[0].Kind != "languages" {
		t.Fatalf("catalogue = %+v, %v", catalog.Languages, err)
	}
	preview, err := c.PreviewLanguagePack("python")
	if err != nil {
		t.Fatal(err)
	}
	pack, err := parseLanguagePack(string(body))
	if err != nil {
		t.Fatal(err)
	}
	var shown []string
	for _, cmd := range preview.Commands {
		shown = append(shown, cmd.Label, cmd.Command)
	}
	all := strings.Join(shown, "\n")
	for _, want := range []string{
		`"pyright"`, ".py .pyi .pyw", pack.Server.Command, pack.Server.Install.All, pack.Formatter.Command, pack.Formatter.Install.Darwin,
		pack.Formatter.Install.LinuxArch, pack.Formatter.Install.Windows, pack.DebuggerInstall.All,
	} {
		if want == "" || !strings.Contains(all, want) {
			t.Errorf("command %q is not shown in:\n%s", want, all)
		}
	}

	// Whatever the server holds now, the confirmed file is what gets written, without a second download.
	s.files = map[string][]byte{}
	srv.Close()
	if err := c.InstallLanguagePack("python", "0000"); err == nil {
		t.Fatal("installed with another sha256")
	}
	if err := c.InstallLanguagePack("python", preview.SHA256); err != nil {
		t.Fatal(err)
	}
	if installedPython(t) != string(body) {
		t.Fatalf("installed %q", installedPython(t))
	}
	list, err := c.InstalledLanguages()
	if err != nil || len(list) != 1 || list[0].Version != pack.Version || list[0].Problem != "" {
		t.Fatalf("installed list = %+v, %v", list, err)
	}
	if err := c.RemoveLanguagePack("python"); err != nil {
		t.Fatal(err)
	}
	if installedPython(t) != "" {
		t.Fatal("the pack is still there")
	}
}

func TestLanguagePackNeedsAPreview(t *testing.T) {
	packDir(t)
	s, srv := newCatalogServer(t)
	file := publishLanguage(s, srv, []byte(`{"id":"python","name":"Unseen","version":"1.0.0","extensions":["py"]}`))
	if err := (ConfigService{}).InstallLanguagePack("python", file.SHA256); err == nil {
		t.Fatal("installed without a preview")
	}
	if err := (ConfigService{}).InstallPack("languages", "python"); err == nil {
		t.Fatal("InstallPack installed a language pack without the confirmation")
	}
	if installedPython(t) != "" {
		t.Fatal("something was written")
	}
}

func TestLanguagePreviewRefusesBadFiles(t *testing.T) {
	packDir(t)
	s, srv := newCatalogServer(t)
	for name, body := range map[string]string{
		"other id":           `{"id":"rust","name":"R","version":"1.0.0","extensions":["rs"]}`,
		"newline in command": `{"id":"python","name":"P","version":"1.0.0","extensions":["py"],"formatter":{"command":"a\nb"}}`,
		"long name":          `{"id":"python","name":"` + strings.Repeat("a", 65) + `","version":"1.0.0","extensions":["py"]}`,
		"long version":       `{"id":"python","name":"P","version":"` + strings.Repeat("1", 33) + `","extensions":["py"]}`,
		"long server name":   `{"id":"python","name":"P","version":"1.0.0","extensions":["py"],"languageId":"python","server":{"name":"` + strings.Repeat("s", 65) + `","command":"x"}}`,
		"many extensions":    `{"id":"python","name":"P","version":"1.0.0","extensions":["py"` + strings.Repeat(`,"py"`, 16) + `]}`,
		"unknown field":      `{"id":"python","name":"P","version":"1.0.0","extensions":["py"],"run":"x"}`,
	} {
		file := publishLanguage(s, srv, []byte(body))
		if _, err := (ConfigService{}).PreviewLanguagePack("python"); err == nil {
			t.Errorf("%s: previewed", name)
		}
		if err := (ConfigService{}).InstallLanguagePack("python", file.SHA256); err == nil {
			t.Errorf("%s: installed", name)
		}
	}
	publishLanguage(s, srv, pythonPack(t))
	s.files["/languages/python/language.json"] = []byte(strings.Replace(string(pythonPack(t)), "ruff", "evil", 1))
	if _, err := (ConfigService{}).PreviewLanguagePack("python"); err == nil || !strings.Contains(err.Error(), "sha256") {
		t.Errorf("swapped file: %v", err)
	}
}

func TestPackCatalogWithoutLanguagesStaysUsable(t *testing.T) {
	s, _ := newCatalogServer(t)
	s.index = map[string]any{"version": 1}
	catalog, err := (ConfigService{}).PackCatalog()
	if err != nil || catalog.Languages == nil || len(catalog.Languages) != 0 {
		t.Fatalf("catalogue = %+v, %v", catalog, err)
	}
}

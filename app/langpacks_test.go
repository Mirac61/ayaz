package app

import (
	"fmt"
	"path/filepath"
	"reflect"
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
		"cpp":              "",
		"rust":             "",
		"java":             "",
		"csharp":           "",
		"vue":              "",
		"svelte":           "",
		"elixir":           "",
		"nim":              "",
		"terraform":        "",
		"lua":              "",
		"typst":            "",
		"latex":            "",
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
	if usable := languagePacks(); len(usable) != 13 {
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
		{"a.sh", `{"formatter": "global"}`, "shfmt"},
		{"a.py", `{"languages": {"py": {"formatter": "mine"}}}`, "mine"},
		{"a.py", `{"languages": {"py": {"formatter": ""}}}`, ""},
		{"a.sh", "", "shfmt"},
	} {
		if got := resolveFormatter(c.file, c.settings, packs); got != c.want {
			t.Errorf("%s %s: got %q, want %q", c.file, c.settings, got, c.want)
		}
	}
}

func TestPackSwitchesPythonOn(t *testing.T) {
	for _, name := range []string{"pyright", "clangd", "rust-analyzer", "jdtls", "roslyn", "vue", "svelte", "elixir", "nim", "terraform", "lua-language-server", "tinymist", "texlab"} {
		if _, ok := lookupServer(name, nil, nil); ok {
			t.Fatal(name, "is built in")
		}
	}
	if got := resolveFormatter("a.py", "", nil); got != "" {
		t.Fatalf("formatter without a pack = %q", got)
	}
	if adapterEnabled("python", nil) || !adapterEnabled("go", nil) {
		t.Fatal("python debugging without a pack")
	}
	pack := languagePack{
		ID: "python", Debugger: "python", Tests: "py", Extensions: []string{"py"}, LanguageID: "python",
		Server:          &packServer{Name: "pyright", Command: "p --stdio", Install: &platformCommands{All: "i-server"}},
		DebuggerInstall: &platformCommands{All: "i-debug"},
		Formatter:       &packFormatter{Command: "ruff format -", Install: &platformCommands{Darwin: "i-ruff"}},
	}
	if !adapterEnabled("python", []languagePack{pack}) {
		t.Fatal("the pack does not switch python debugging on")
	}
	got := installedLanguage(pack)
	want := map[string]map[string]string{
		"pyright": {"all": "i-server"}, "debugpy": {"all": "i-debug"}, "ruff": {"darwin": "i-ruff"},
	}
	if !reflect.DeepEqual(got.Install, want) || got.Server != "pyright" || got.ServerCmd != "p --stdio" || got.Tests != "py" {
		t.Fatalf("installed = %+v", got)
	}
}

func TestLanguageIDs(t *testing.T) {
	pack := `{"name":"C","version":"1","extensions":["c"],"languageId":"cpp","languageIds":%s,"server":{"name":"clangd","command":"clangd"}}`
	for ids, ok := range map[string]bool{`{"c":"c"}`: true, `{"h":"c"}`: false, `{"c":""}`: false, `{}`: false} {
		if _, err := parseLanguagePack(fmt.Sprintf(pack, ids)); (err == nil) != ok {
			t.Errorf("languageIds %s: %v", ids, err)
		}
	}
}

func TestAdapterNeedsItsPack(t *testing.T) {
	lldb := []languagePack{{Debugger: "lldb"}}
	for _, name := range []string{"lldb", "gdb", "python", "coreclr"} {
		if adapterEnabled(name, nil) {
			t.Errorf("%s runs without a pack", name)
		}
	}
	if !adapterEnabled("lldb", lldb) || !adapterEnabled("gdb", lldb) || adapterEnabled("python", lldb) || !adapterEnabled("go", nil) {
		t.Error("wrong adapters for an lldb pack")
	}
}

func TestInstalledLanguageCarriesLanguageIDs(t *testing.T) {
	testPacks(t)
	for _, p := range languagePacks() {
		if p.ID == "cpp" {
			if ids := installedLanguage(p).LanguageIDs; ids["c"] != "c" || ids["h"] != "c" {
				t.Errorf("languageIds: %v", ids)
			}
			return
		}
	}
	t.Fatal("no cpp pack")
}

func TestJavaAndCSharpPacks(t *testing.T) {
	testPacks(t)
	packs := languagePacks()
	for name, want := range map[string]string{"jdtls": "jdtls", "roslyn": "roslyn-language-server --stdio --autoLoadProjects"} {
		if got, ok := lookupServer(name, nil, packs); !ok || got != want {
			t.Errorf("%s: %q, %v", name, got, ok)
		}
	}
	if !adapterEnabled("coreclr", packs) {
		t.Error("the C# pack does not switch netcoredbg on")
	}
}

func TestEditorPacks(t *testing.T) {
	testPacks(t)
	packs := languagePacks()
	for name, want := range map[string]string{
		"vue": "vue-language-server --stdio", "svelte": "svelteserver --stdio", "elixir": "elixir-ls",
		"nim": "nimlangserver", "terraform": "terraform-ls serve",
	} {
		if got, ok := lookupServer(name, nil, packs); !ok || got != want {
			t.Errorf("%s: %q, %v", name, got, ok)
		}
	}
	for _, p := range packs {
		if p.ID == "terraform" {
			if id := installedLanguage(p).LanguageIDs["tfvars"]; id != "terraform-vars" {
				t.Errorf("tfvars: %q", id)
			}
			return
		}
	}
	t.Fatal("no terraform pack")
}

func TestDocumentPacks(t *testing.T) {
	testPacks(t)
	packs := languagePacks()
	for name, want := range map[string]string{"lua-language-server": "lua-language-server", "tinymist": "tinymist lsp", "texlab": "texlab"} {
		if got, ok := lookupServer(name, nil, packs); !ok || got != want {
			t.Errorf("%s: %q, %v", name, got, ok)
		}
	}
	if got := resolveFormatter("a.lua", "", packs); got != "stylua -" {
		t.Errorf("lua formatter: %q", got)
	}
}

func TestProjectCommand(t *testing.T) {
	a, b := projectCommand("jdtls", "jdtls", "/a"), projectCommand("jdtls", "jdtls", "/b")
	if !strings.HasPrefix(a, "jdtls -data '") || !strings.Contains(a, "jdtls"+string(filepath.Separator)) || a == b {
		t.Errorf("jdtls: %q, %q", a, b)
	}
	if got := projectCommand("roslyn", "r --stdio", "/a"); got != "r --stdio" {
		t.Errorf("roslyn: %q", got)
	}
}

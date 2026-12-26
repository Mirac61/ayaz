package app

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func hexSum(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func TestUIPluginInstallAndConsent(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	js := "ayaz.toast('hi')"
	manifest := `{"id":"demo","name":"Demo","version":"1.0.0","files":{"main.js":"` + hexSum(js) + `"}}`
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/index.json":
			_, _ = w.Write([]byte(`{"ui":[{"id":"demo","manifest":{"url":"` + srv.URL + `/demo/plugin.json","sha256":"` + hexSum(manifest) + `"}}]}`))
		case "/demo/plugin.json":
			_, _ = w.Write([]byte(manifest))
		case "/demo/main.js":
			_, _ = w.Write([]byte(js))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	t.Setenv("AYAZ_PACKS_URL", srv.URL+"/index.json")

	c := ConfigService{}
	if err := c.InstallUIPlugin("demo"); err != nil {
		t.Fatal(err)
	}
	get := func() UIPlugin {
		t.Helper()
		list, err := c.UIPlugins()
		if err != nil || len(list) != 1 {
			t.Fatal(list, err)
		}
		return list[0]
	}
	p := get()
	if p.Allowed || p.JS != "" || p.Hash == "" {
		t.Fatalf("code handed out before consent: %+v", p)
	}
	if err := c.AllowUIPlugin("demo", p.Hash); err != nil {
		t.Fatal(err)
	}
	if p = get(); !p.Allowed || p.JS != js {
		t.Fatalf("not usable after consent: %+v", p)
	}
	// Any change to the manifest is a new version that needs consent again.
	dir, _ := uiPluginDir()
	if err := os.WriteFile(filepath.Join(dir, "demo", "plugin.json"), []byte(manifest+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if p = get(); p.Allowed || p.JS != "" {
		t.Fatalf("consent survived a changed manifest: %+v", p)
	}
}

func TestUIPluginRevokeAndRemove(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	js := "ayaz.toast('hi')"
	manifest := `{"id":"demo","name":"Demo","version":"1.0.0","files":{"main.js":"` + hexSum(js) + `"}}`
	dir, err := uiPluginDir()
	if err != nil {
		t.Fatal(err)
	}
	pluginDir := filepath.Join(dir, "demo")
	if err := os.MkdirAll(pluginDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "plugin.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "main.js"), []byte(js), 0o600); err != nil {
		t.Fatal(err)
	}

	c := ConfigService{}
	if err := c.AllowUIPlugin("../bad", "abc"); err == nil {
		t.Fatal("invalid plugin id accepted by AllowUIPlugin")
	}
	list, err := c.UIPlugins()
	if err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}
	if err := c.AllowUIPlugin("demo", list[0].Hash); err != nil {
		t.Fatal(err)
	}
	if err := c.AllowUIPlugin("demo", ""); err != nil {
		t.Fatal(err)
	}
	list, err = c.UIPlugins()
	if err != nil || len(list) != 1 || list[0].Allowed || list[0].JS != "" {
		t.Fatalf("consent not revoked: %+v (err=%v)", list, err)
	}

	// Re-allow before removal to verify RemoveUIPlugin also drops the saved grant.
	if err := c.AllowUIPlugin("demo", list[0].Hash); err != nil {
		t.Fatal(err)
	}
	if err := c.RemoveUIPlugin("demo"); err != nil {
		t.Fatal(err)
	}
	list, err = c.UIPlugins()
	if err != nil || len(list) != 0 {
		t.Fatalf("plugin still listed after remove: %+v (err=%v)", list, err)
	}
	if _, err := os.Stat(pluginDir); !os.IsNotExist(err) {
		t.Fatalf("plugin folder still exists: %v", err)
	}
	allowed, err := uiAllowed()
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := allowed["demo"]; ok {
		t.Fatalf("consent entry survived remove: %+v", allowed)
	}
}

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

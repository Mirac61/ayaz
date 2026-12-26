package app

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/Mirac61/ayaz/internal/uiplugins"
)

// UIPlugin is one installed UI plugin. Its code comes only once the user allowed exactly this version.
type UIPlugin struct {
	uiplugins.Plugin
	Allowed bool `json:"allowed"`
}

const uiAllowedFile = "ui-allowed.json"

func uiPluginDir() (string, error) {
	dir, err := configDir()
	return filepath.Join(dir, "ui"), err
}

func uiAllowed() (map[string]string, error) {
	dir, err := configDir()
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	b, err := os.ReadFile(filepath.Join(dir, uiAllowedFile))
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	return out, json.Unmarshal(b, &out)
}

func saveUIAllowed(allowed map[string]string) error {
	dir, err := configDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(allowed, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, uiAllowedFile), b)
}

// UIPlugins lists the installed UI plugins.
func (ConfigService) UIPlugins() ([]UIPlugin, error) {
	dir, err := uiPluginDir()
	if err != nil {
		return nil, err
	}
	list, err := uiplugins.List(dir)
	if err != nil {
		return nil, err
	}
	allowed, err := uiAllowed()
	if err != nil {
		return nil, err
	}
	out := []UIPlugin{}
	for _, p := range list {
		ok := p.Hash != "" && allowed[p.ID] == p.Hash
		if !ok {
			p.JS, p.CSS = "", ""
		}
		out = append(out, UIPlugin{p, ok})
	}
	return out, nil
}

// AllowUIPlugin allows the version the user was shown; "" takes the consent back.
func (ConfigService) AllowUIPlugin(id, hash string) error {
	if !packID.MatchString(id) {
		return errors.New("not a plugin id")
	}
	trustMu.Lock()
	defer trustMu.Unlock()
	allowed, err := uiAllowed()
	if err != nil {
		return err
	}
	if hash == "" {
		delete(allowed, id)
	} else {
		allowed[id] = hash
	}
	if err := saveUIAllowed(allowed); err != nil {
		return err
	}
	configChanged("ui")
	return nil
}

// UICatalogEntry is one entry of the catalogue's "ui" list; the manifest names the hashes of the other files.
type UICatalogEntry struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Version     string   `json:"version"`
	Author      string   `json:"author"`
	Description string   `json:"description"`
	Manifest    PackFile `json:"manifest"`
}

// UICatalog reads the UI plugins the catalogue offers.
func (ConfigService) UICatalog() ([]UICatalogEntry, error) {
	raw, err := fetchPackFile(catalogURL(), maxCatalogBytes)
	if err != nil {
		return nil, err
	}
	index := struct {
		UI []UICatalogEntry `json:"ui"`
	}{UI: []UICatalogEntry{}}
	if err := json.Unmarshal(raw, &index); err != nil {
		return nil, err
	}
	return index.UI, nil
}

// InstallUIPlugin downloads a catalogue plugin. Every file is verified before the folder is replaced; it still has to
// be allowed before it runs.
func (c ConfigService) InstallUIPlugin(id string) error {
	list, err := c.UICatalog()
	if err != nil {
		return err
	}
	i := slices.IndexFunc(list, func(e UICatalogEntry) bool { return e.ID == id })
	if i < 0 {
		return errors.New("not in the catalogue: " + id)
	}
	entry := list[i].Manifest
	base, ok := strings.CutSuffix(entry.URL, "/"+uiplugins.ManifestName)
	if !ok {
		return errors.New("the catalogue must name a plugin.json")
	}
	base += "/"
	raw, err := downloadPackFile(entry, "ui", id)
	if err != nil {
		return err
	}
	m, err := uiplugins.ParseManifest(id, raw)
	if err != nil {
		return err
	}
	files := map[string][]byte{uiplugins.ManifestName: raw}
	for name, sha := range m.Files {
		b, err := downloadPackFile(PackFile{URL: base + name, SHA256: sha}, "ui", id)
		if err != nil {
			return err
		}
		if err := uiplugins.Check(m, name, b); err != nil {
			return err
		}
		files[name] = b
	}
	if err := replacePack("ui", id, files); err != nil {
		return err
	}
	configChanged("ui")
	return nil
}

// RemoveUIPlugin deletes an installed UI plugin and the consent for it.
// Consent is revoked first so a partial failure never leaves an orphaned grant behind.
func (c ConfigService) RemoveUIPlugin(id string) error {
	if !packID.MatchString(id) {
		return errors.New("not a plugin id")
	}
	if err := c.AllowUIPlugin(id, ""); err != nil {
		return err
	}
	dir, err := uiPluginDir()
	if err != nil {
		return err
	}
	if err := removeTree(filepath.Join(dir, id)); err != nil {
		return err
	}
	configChanged("ui")
	return nil
}

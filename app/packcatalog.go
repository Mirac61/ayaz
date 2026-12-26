package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/Mirac61/ayaz/internal/plugins"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// The pack catalog is the index.json of the ayaz-packs repository: every theme, icon and language pack and plugin it offers, with the URL,
// size and sha256 of the file to download. Settings lists it under "Browse", and an install writes the verified file
// into <config>/themes|icons|languages/<id> or plugins/<id>.wasm, so the editor only ever reads what it has hashed itself.
// Language packs carry shell commands and go through langcatalog.go, which shows them before anything is written.
const defaultPackCatalogURL = "https://raw.githubusercontent.com/Mirac61/ayaz-packs/main/index.json"

// The catalogue and every file it names are far smaller than this; the cap is only there so a hostile or broken
// server cannot stream the editor out of memory.
const maxCatalogBytes = 1 << 20
const maxPackBytes = 4 << 20

// PackFile is one download of the catalogue: where it comes from and what it must hash to.
type PackFile struct {
	URL    string `json:"url"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

// CatalogPack is one row of the catalogue as Settings lists it: what the pack is and the file that installs it.
type CatalogPack struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Version     string    `json:"version"`
	Author      string    `json:"author"`
	Description string    `json:"description"`
	Kind        string    `json:"kind"` // "themes", "icons", "languages" or "plugins", the folder it installs into
	File        PackFile  `json:"file"` // theme.json, icons.json, language.json or the .wasm
	Preview     *PackFile `json:"preview"`
	Readme      *PackFile `json:"readme"` // plugins only
}

// PackCatalog is index.json, normalised so every kind lists the same way.
type PackCatalog struct {
	Version   int           `json:"version"`
	Themes    []CatalogPack `json:"themes"`
	Icons     []CatalogPack `json:"icons"`
	Languages []CatalogPack `json:"languages"`
	Plugins   []CatalogPack `json:"plugins"`
}

// PackProgress is the "ayaz:packs:progress" payload: how much of one file has arrived.
type PackProgress struct {
	Kind    string `json:"kind"`
	ID      string `json:"id"`
	Written int64  `json:"written"`
	Total   int64  `json:"total"`
}

// packCatalogFile is one entry of index.json; the pack's own file sits under "theme", "icons", "language" or "plugin".
type packCatalogFile struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Version     string    `json:"version"`
	Author      string    `json:"author"`
	Description string    `json:"description"`
	Theme       *PackFile `json:"theme"`
	Icons       *PackFile `json:"icons"`
	Language    *PackFile `json:"language"`
	Plugin      *PackFile `json:"plugin"`
	Preview     *PackFile `json:"preview"`
	Readme      *PackFile `json:"readme"`
}

type packCatalogIndex struct {
	Version   int               `json:"version"`
	Themes    []packCatalogFile `json:"themes"`
	Icons     []packCatalogFile `json:"icons"`
	Languages []packCatalogFile `json:"languages"`
	Plugins   []packCatalogFile `json:"plugins"`
}

// catalogURL is the catalogue to read; AYAZ_PACKS_URL points it at a local server (tests, a fork).
func catalogURL() string {
	if u := os.Getenv("AYAZ_PACKS_URL"); u != "" {
		return u
	}
	return defaultPackCatalogURL
}

// fetchPackFile reads one small file (the catalogue) with a timeout and a cap.
func fetchPackFile(url string, limit int64) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("pack catalogue: %w", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("pack catalogue: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("pack catalogue: %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, fmt.Errorf("pack catalogue: %w", err)
	}
	if int64(len(body)) > limit {
		return nil, errors.New("pack catalogue is larger than 1 MB")
	}
	return body, nil
}

// PackCatalog reads index.json from the ayaz-packs repository.
func (ConfigService) PackCatalog() (PackCatalog, error) {
	raw, err := fetchPackFile(catalogURL(), maxCatalogBytes)
	if err != nil {
		return PackCatalog{}, err
	}
	var index packCatalogIndex
	if err := json.Unmarshal(raw, &index); err != nil {
		return PackCatalog{}, fmt.Errorf("pack catalogue: %w", err)
	}
	out := PackCatalog{Version: index.Version, Themes: make([]CatalogPack, 0, len(index.Themes)), Icons: make([]CatalogPack, 0, len(index.Icons)), Languages: make([]CatalogPack, 0, len(index.Languages)), Plugins: make([]CatalogPack, 0, len(index.Plugins))}
	for _, e := range index.Themes {
		if e.Theme == nil {
			continue // a theme row without a file cannot be installed; the checker in ayaz-packs catches it earlier
		}
		out.Themes = append(out.Themes, CatalogPack{
			ID: e.ID, Name: e.Name, Version: e.Version, Author: e.Author, Description: e.Description,
			Kind: "themes", File: *e.Theme, Preview: e.Preview,
		})
	}
	for _, e := range index.Icons {
		if e.Icons == nil {
			continue
		}
		out.Icons = append(out.Icons, CatalogPack{
			ID: e.ID, Name: e.Name, Version: e.Version, Author: e.Author, Description: e.Description,
			Kind: "icons", File: *e.Icons, Preview: e.Preview,
		})
	}
	for _, e := range index.Languages {
		if e.Language == nil {
			continue
		}
		out.Languages = append(out.Languages, CatalogPack{
			ID: e.ID, Name: e.Name, Version: e.Version, Author: e.Author, Description: e.Description,
			Kind: "languages", File: *e.Language,
		})
	}
	for _, e := range index.Plugins {
		if e.Plugin == nil {
			continue
		}
		out.Plugins = append(out.Plugins, CatalogPack{
			ID: e.ID, Name: e.Name, Version: e.Version, Author: e.Author, Description: e.Description,
			Kind: "plugins", File: *e.Plugin, Readme: e.Readme,
		})
	}
	return out, nil
}

// InstallPack downloads one pack of the catalogue and writes it into <config>/<kind>/<id>, preview included. The
// sha256 from the catalogue is checked before anything touches the pack folder, so a truncated or swapped download
// never replaces a pack that worked before.
func (c ConfigService) InstallPack(kind, id string) error {
	if kind == "plugins" {
		return errors.New("plugins only through InstallPlugin, with the confirmed sha256")
	}
	if kind != "themes" && kind != "icons" {
		return errors.New("not a pack kind") // languages only through InstallLanguagePack, after the preview
	}
	pack, err := catalogEntry(kind, id)
	if err != nil {
		return err
	}
	data, err := downloadPackFile(pack.File, kind, id)
	if err != nil {
		return err
	}
	if err := checkPackID(data, id); err != nil {
		return err
	}
	files := map[string][]byte{"icons.json": data}
	if kind == "themes" {
		files = map[string][]byte{"theme.json": data}
	}
	if pack.Preview != nil {
		if preview, err := downloadPackFile(*pack.Preview, kind, id); err == nil {
			files["preview.png"] = preview
		}
	}
	if err := replacePack(kind, id, files); err != nil {
		return err
	}
	packsChanged(kind)
	return nil
}

// packsChanged tells every window that the theme or icon folders changed; a variable so a test can watch it.
var packsChanged = configChanged

// InstallPlugin writes one .wasm of the catalogue to <config>/plugins/<id>.wasm; open windows pick it up. The
// sha256 is the one the confirmation showed: a catalogue that changed since then is rejected, not installed.
func (c ConfigService) InstallPlugin(id, sha256 string) error {
	pack, err := catalogEntry("plugins", id)
	if err != nil {
		return err
	}
	if sha256 == "" || pack.File.SHA256 != sha256 {
		return errors.New("the catalogue changed since the confirmation; open the plugin again")
	}
	data, err := downloadPackFile(pack.File, "plugins", id)
	if err != nil {
		return err
	}
	dir, err := pluginDir()
	if err != nil {
		return err
	}
	if err := plugins.Install(dir, id, data); err != nil {
		return err
	}
	c.ReloadPlugins()
	return nil
}

// PluginReadme is the readme the catalogue names for one plugin, checked like every other download.
func (ConfigService) PluginReadme(id string) (string, error) {
	pack, err := catalogEntry("plugins", id)
	if err != nil {
		return "", err
	}
	if pack.Readme == nil {
		return "", errors.New("this plugin has no readme")
	}
	// no kind: reading is not an install, so no card shows its progress
	data, err := downloadPackFile(*pack.Readme, "", id)
	return string(data), err
}

// replacePack puts the files into <config>/<kind>/<id>, replacing the pack that is there.
func replacePack(kind, id string, files map[string][]byte) error {
	root, err := packsDir(kind)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	// The pack is written beside its folder and renamed in, so a failed install never leaves a half pack behind and
	// never deletes the one that was there before it was complete.
	stage, err := os.MkdirTemp(root, ".install-"+id+"-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(stage, name), data, 0o644); err != nil && name != "preview.png" {
			return err // a preview is a nicety, not the pack
		}
	}
	// The pack that is there now is moved aside, not deleted: if the staged one cannot take its place, the backup goes
	// back, so a failed replacement never leaves the pack that worked before half gone.
	dest := filepath.Join(root, id)
	aside := ""
	if _, err := os.Lstat(dest); err == nil {
		trash, err := os.MkdirTemp(root, ".old-"+id+"-")
		if err != nil {
			return err
		}
		aside = filepath.Join(trash, id)
		if err := os.Rename(dest, aside); err != nil {
			_ = os.RemoveAll(trash)
			return err
		}
	}
	if err := renamePack(stage, dest); err != nil {
		if aside != "" {
			// The backup is only dropped once the old pack is back; otherwise it is the sole copy left.
			if back := renamePack(aside, dest); back != nil {
				return fmt.Errorf("%w; the old pack is kept at %s", err, aside)
			}
			_ = removeTree(filepath.Dir(aside))
		}
		return err
	}
	if aside != "" {
		_ = removeTree(filepath.Dir(aside))
	}
	return nil
}

// renamePack moves a pack folder into place; a variable so a test can make that step fail.
var renamePack = os.Rename

// removeTree deletes a folder that may hold a read-only one: a hand-built pack can, and RemoveAll would stop at it.
func removeTree(path string) error {
	_ = filepath.WalkDir(path, func(p string, d os.DirEntry, err error) error {
		if err == nil && d.IsDir() {
			_ = os.Chmod(p, 0o755)
		}
		return nil
	})
	return os.RemoveAll(path)
}

// catalogEntry looks one id up in the catalogue, so an install can only ever fetch what the catalogue names.
func catalogEntry(kind, id string) (CatalogPack, error) {
	if kind != "themes" && kind != "icons" && kind != "languages" && kind != "plugins" {
		return CatalogPack{}, errors.New("not a pack kind")
	}
	if !packID.MatchString(id) {
		return CatalogPack{}, errors.New("not a pack id")
	}
	catalog, err := (ConfigService{}).PackCatalog()
	if err != nil {
		return CatalogPack{}, err
	}
	packs := catalog.Themes
	switch kind {
	case "icons":
		packs = catalog.Icons
	case "languages":
		packs = catalog.Languages
	case "plugins":
		packs = catalog.Plugins
	}
	for _, p := range packs {
		if p.ID == id {
			return p, nil
		}
	}
	return CatalogPack{}, errors.New("no such pack in the catalogue")
}

// checkPackID rejects a file whose own "id" is not the folder it is installed into: the listing shows the id in the
// file, so a pack must not be able to install itself under another name.
func checkPackID(data []byte, id string) error {
	var meta struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(data, &meta); err != nil {
		return fmt.Errorf("pack file is not valid JSON: %w", err)
	}
	if meta.ID != id {
		return fmt.Errorf(`the "id" in the pack file must be "%s"`, id)
	}
	return nil
}

// downloadPackFile fetches one catalogue file, checks it against the catalogue's size and sha256, and reports the
// progress as it arrives.
func downloadPackFile(file PackFile, kind, id string) ([]byte, error) {
	if file.URL == "" || file.SHA256 == "" {
		return nil, errors.New("the catalogue entry has no url or sha256")
	}
	req, err := http.NewRequest(http.MethodGet, file.URL, nil)
	if err != nil {
		return nil, fmt.Errorf("pack download: %w", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	resp, err := http.DefaultClient.Do(req.WithContext(ctx))
	if err != nil {
		return nil, fmt.Errorf("pack download: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("pack download: %s", resp.Status)
	}
	total := file.Size
	if total <= 0 && resp.ContentLength > 0 {
		total = resp.ContentLength
	}
	hasher := sha256.New()
	var body bytes.Buffer
	var written int64
	buf := make([]byte, 32<<10)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			written += int64(n)
			if written > maxPackBytes {
				return nil, errors.New("pack file is larger than 4 MB")
			}
			hasher.Write(buf[:n])
			body.Write(buf[:n])
			emitPackProgress(PackProgress{Kind: kind, ID: id, Written: written, Total: total})
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return nil, fmt.Errorf("pack download: %w", rerr)
		}
	}
	emitPackProgress(PackProgress{Kind: kind, ID: id, Written: written, Total: written})
	if file.Size > 0 && written != file.Size {
		return nil, fmt.Errorf("pack download: got %d bytes, the catalogue says %d", written, file.Size)
	}
	if got := hex.EncodeToString(hasher.Sum(nil)); got != file.SHA256 {
		return nil, errors.New("pack download: the sha256 does not match the catalogue")
	}
	return body.Bytes(), nil
}

// emitPackProgress reports one download step to the settings window; without a running app (tests) there is nobody
// to tell.
func emitPackProgress(p PackProgress) {
	if a := application.Get(); a != nil && p.Kind != "" {
		a.Event.Emit("ayaz:packs:progress", p)
	}
}

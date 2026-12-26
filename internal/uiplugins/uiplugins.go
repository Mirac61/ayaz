// Package uiplugins reads UI plugins: a folder with plugin.json, main.js and style.css. The manifest names the sha256
// of every file, so allowing the manifest allows exactly these bytes. The script only ever runs in a sandboxed frame
// (frontend/src/core/uiPlugins.ts); the style sheet applies to the app and therefore may not load anything.
package uiplugins

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	ManifestName = "plugin.json"
	maxManifest  = 16 << 10
	maxFile      = 256 << 10
)

// Files are the only files a plugin may name.
var Files = []string{"main.js", "style.css"}

// Permissions are the rights a manifest may ask for.
var Permissions = []string{"editor:read", "editor:write"}

var validID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,31}$`)

// What could make a style sheet fetch something (and so send data out). Escapes would hide any of these.
var cssLoads = regexp.MustCompile(`(?i)@import|url\s*\(|src\s*\(|image(-set)?\s*\(|\\`)

// Manifest is plugin.json.
type Manifest struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Version     string            `json:"version"`
	Description string            `json:"description"`
	Permissions []string          `json:"permissions"`
	Files       map[string]string `json:"files"`
}

// Plugin is a manifest with its verified files. Hash is what consent is given for. A broken plugin has only ID and Error.
type Plugin struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Version     string   `json:"version"`
	Description string   `json:"description"`
	Permissions []string `json:"permissions"`
	Hash        string   `json:"hash"`
	JS          string   `json:"js"`
	CSS         string   `json:"css"`
	Error       string   `json:"error"`
	// Styles says there is a style sheet, also while the code is held back for consent.
	Styles bool `json:"styles"`
}

func sum(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// printable keeps a manifest from hiding or reordering the text of the consent question.
func printable(s string, limit int) bool {
	return strings.TrimSpace(s) != "" && len(s) <= limit && !strings.ContainsFunc(s, func(r rune) bool { return !unicode.IsPrint(r) })
}

// ParseManifest checks a plugin.json on its own; id is the folder or catalogue name it has to carry.
func ParseManifest(id string, b []byte) (Manifest, error) {
	if len(b) > maxManifest {
		return Manifest{}, fmt.Errorf("plugin.json is larger than %d bytes", maxManifest)
	}
	var m Manifest
	if err := json.Unmarshal(b, &m); err != nil {
		return m, fmt.Errorf("plugin.json: %w", err)
	}
	switch {
	case !validID.MatchString(id) || m.ID != id:
		return m, fmt.Errorf("plugin.json: \"id\" must be %q", id)
	case !printable(m.Name, 60) || !printable(m.Version, 32):
		return m, errors.New("plugin.json: \"name\" (at most 60 bytes) and \"version\" (at most 32) are needed, printable")
	case len(m.Files) == 0:
		return m, errors.New("plugin.json: no \"files\"")
	}
	for _, p := range m.Permissions {
		if !slices.Contains(Permissions, p) {
			return m, fmt.Errorf("plugin.json: unknown permission %q", p)
		}
	}
	for name := range m.Files {
		if !slices.Contains(Files, name) {
			return m, fmt.Errorf("plugin.json: %q is not one of %s", name, strings.Join(Files, ", "))
		}
	}
	return m, nil
}

// Check verifies one file of a manifest.
func Check(m Manifest, name string, b []byte) error {
	if len(b) > maxFile {
		return fmt.Errorf("%s is larger than 256 KB", name)
	}
	if sum(b) != m.Files[name] {
		return fmt.Errorf("%s does not match the sha256 in plugin.json", name)
	}
	if name == "style.css" && cssLoads.Match(b) {
		return errors.New("style.css may not use @import, url(), src(), image() or backslashes")
	}
	return nil
}

// read reads a regular file below root; os.Root refuses links that lead out of it.
func read(root *os.Root, name string, limit int64) ([]byte, error) {
	f, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close() //nolint:errcheck // only read
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = fmt.Errorf("%s is too large", name)
	}
	return b, err
}

// Load reads the plugin in dir/<id>.
func Load(dir, id string) Plugin {
	p := Plugin{ID: id}
	fail := func(err error) Plugin { return Plugin{ID: id, Error: err.Error()} }
	if !validID.MatchString(id) {
		return fail(errors.New("bad folder name"))
	}
	all, err := os.OpenRoot(dir)
	if err != nil {
		return fail(err)
	}
	defer all.Close() //nolint:errcheck // only read
	root, err := all.OpenRoot(id)
	if err != nil {
		return fail(err)
	}
	defer root.Close() //nolint:errcheck // only read
	raw, err := read(root, ManifestName, maxManifest)
	if err != nil {
		return fail(err)
	}
	m, err := ParseManifest(id, raw)
	if err != nil {
		return fail(err)
	}
	for name := range m.Files {
		b, err := read(root, name, maxFile)
		if err == nil {
			err = Check(m, name, b)
		}
		if err != nil {
			return fail(err)
		}
		if name == "main.js" {
			p.JS = string(b)
		} else {
			p.CSS, p.Styles = string(b), true
		}
	}
	p.Name, p.Version, p.Description, p.Permissions, p.Hash = m.Name, m.Version, m.Description, m.Permissions, sum(raw)
	return p
}

// List loads every plugin folder under dir; a missing dir has none.
func List(dir string) ([]Plugin, error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []Plugin{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []Plugin{}
	for _, e := range entries {
		if e.IsDir() && validID.MatchString(e.Name()) {
			out = append(out, Load(dir, e.Name()))
		}
	}
	return out, nil
}

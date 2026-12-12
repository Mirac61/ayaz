package app

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
)

// ThemePack is one folder under <config>/themes: theme.json and what Settings needs to list it. The colours and their
// names are checked in the frontend, like settings.json; Go only reads the file and the few fields that name a pack.
type ThemePack struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Author      string `json:"author"`
	Description string `json:"description"`
	Problem     string `json:"problem"` // why the pack cannot be used; "" when the file is there and is JSON
	JSON        string `json:"json"`    // theme.json as written; "" without a file
}

// A folder name is an id: it never leaves the themes folder, so no separators and no dots.
var packID = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)

func themesDir() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "themes"), nil
}

// ThemePacks lists <config>/themes/<id>/theme.json; a symlinked folder counts when its target is one. A folder
// without a file, with broken JSON or with another id in theme.json stays in the list with Problem set, so Settings
// can say why it is skipped instead of hiding it.
func (ConfigService) ThemePacks() ([]ThemePack, error) {
	root, err := themesDir()
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return []ThemePack{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []ThemePack{}
	for _, e := range entries {
		if !packID.MatchString(e.Name()) {
			continue
		}
		isDir := e.IsDir()
		if e.Type()&fs.ModeSymlink != 0 {
			// A linked pack folder counts when its target is a folder; a broken link is reported, not hidden.
			st, err := os.Stat(filepath.Join(root, e.Name()))
			if err != nil {
				out = append(out, ThemePack{ID: e.Name(), Problem: "the linked folder cannot be read"})
				continue
			}
			isDir = st.IsDir()
		}
		if !isDir {
			continue
		}
		p := ThemePack{ID: e.Name()}
		b, err := os.ReadFile(filepath.Join(root, e.Name(), "theme.json"))
		if err != nil {
			p.Problem = "no readable theme.json"
			out = append(out, p)
			continue
		}
		p.JSON = string(b)
		var meta struct {
			ID          string `json:"id"`
			Name        string `json:"name"`
			Version     string `json:"version"`
			Author      string `json:"author"`
			Description string `json:"description"`
		}
		if err := json.Unmarshal(b, &meta); err != nil {
			p.Problem = "theme.json is not valid JSON"
		} else if meta.ID != e.Name() {
			p.Problem = `the "id" in theme.json must match the folder name`
		} else {
			p.Name, p.Version, p.Author, p.Description = meta.Name, meta.Version, meta.Author, meta.Description
		}
		out = append(out, p)
	}
	return out, nil
}

// RemoveThemePack deletes one pack folder. The id must be a folder name; a missing folder is not an error.
func (ConfigService) RemoveThemePack(id string) error {
	if !packID.MatchString(id) {
		return errors.New("not a theme pack id")
	}
	root, err := themesDir()
	if err != nil {
		return err
	}
	// RemoveAll does not follow a symlink at its last element, but it does follow the folders above it: resolve the
	// themes folder so a linked config folder still only loses the pack inside it.
	real, err := filepath.EvalSymlinks(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	// If picture cleanup fails, leave the pack in place so the gallery can keep listing it and retry removal.
	if err := (ConfigService{}).RemoveThemeBackground(id); err != nil {
		return err
	}
	if err := os.RemoveAll(filepath.Join(real, id)); err != nil {
		return err
	}
	return nil
}

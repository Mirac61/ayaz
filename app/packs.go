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

// IconPack is one folder under <config>/icons: icons.json and what Settings needs to list it. The glyphs and their
// names are checked in the frontend, like settings.json; Go only reads the file and the few fields that name a pack.
type IconPack struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Author      string `json:"author"`
	Description string `json:"description"`
	Problem     string `json:"problem"` // why the pack cannot be used; "" when the file is there and is JSON
	JSON        string `json:"json"`    // icons.json as written; "" without a file
}

// A folder name is an id: it never leaves the pack folder, so no separators and no dots.
var packID = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)

func packsDir(kind string) (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, kind), nil
}

// packMeta is what one pack folder holds: the file with the pack's data and the few fields that name it.
type packMeta struct {
	ID          string
	Name        string
	Version     string
	Author      string
	Description string
	Problem     string
	JSON        string
}

// listPacks lists the pack folders in <config>/<kind>: a symlinked folder counts when its target is one. A folder
// without the file, with broken JSON or with another id in the file stays in the list with Problem set, so Settings
// can say why it is skipped instead of hiding it.
func listPacks(kind, file string) ([]packMeta, error) {
	root, err := packsDir(kind)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return []packMeta{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []packMeta{}
	for _, e := range entries {
		if !packID.MatchString(e.Name()) {
			continue
		}
		isDir := e.IsDir()
		if e.Type()&fs.ModeSymlink != 0 {
			// A linked pack folder counts when its target is a folder; a broken link is reported, not hidden.
			st, err := os.Stat(filepath.Join(root, e.Name()))
			if err != nil {
				out = append(out, packMeta{ID: e.Name(), Problem: "the linked folder cannot be read"})
				continue
			}
			isDir = st.IsDir()
		}
		if !isDir {
			continue
		}
		p := packMeta{ID: e.Name()}
		b, err := os.ReadFile(filepath.Join(root, e.Name(), file))
		if err != nil {
			p.Problem = "no readable " + file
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
			p.Problem = file + " is not valid JSON"
		} else if meta.ID != e.Name() {
			p.Problem = `the "id" in ` + file + ` must match the folder name`
		} else {
			p.Name, p.Version, p.Author, p.Description = meta.Name, meta.Version, meta.Author, meta.Description
		}
		out = append(out, p)
	}
	return out, nil
}

// ThemePacks lists <config>/themes/<id>/theme.json; a symlinked folder counts when its target is one. A folder
// without a file, with broken JSON or with another id in theme.json stays in the list with Problem set, so Settings
// can say why it is skipped instead of hiding it.
func (ConfigService) ThemePacks() ([]ThemePack, error) {
	packs, err := listPacks("themes", "theme.json")
	if err != nil {
		return nil, err
	}
	out := make([]ThemePack, 0, len(packs))
	for _, p := range packs {
		out = append(out, ThemePack(p))
	}
	return out, nil
}

// IconPacks lists <config>/icons/<id>/icons.json; the same listing as the theme packs, for the icon packs.
func (ConfigService) IconPacks() ([]IconPack, error) {
	packs, err := listPacks("icons", "icons.json")
	if err != nil {
		return nil, err
	}
	out := make([]IconPack, 0, len(packs))
	for _, p := range packs {
		out = append(out, IconPack(p))
	}
	return out, nil
}

// RemoveThemePack deletes one pack folder together with the preview picture stored for it. The id must be a folder
// name; a missing folder is not an error.
func (ConfigService) RemoveThemePack(id string) error {
	// The picture goes with the theme; if it cannot be removed, the pack stays so the gallery can retry.
	if err := (ConfigService{}).RemoveThemeBackground(id); err != nil {
		return err
	}
	if err := removePack("themes", "theme", id); err != nil {
		return err
	}
	packsChanged("themes")
	return nil
}

// RemoveIconPack deletes one pack folder. The id must be a folder name; a missing folder is not an error.
func (ConfigService) RemoveIconPack(id string) error {
	if err := removePack("icons", "icon", id); err != nil {
		return err
	}
	packsChanged("icons")
	return nil
}

// removePack deletes <config>/<kind>/<id>. The id must be a folder name; a missing folder is not an error.
func removePack(kind, what, id string) error {
	if !packID.MatchString(id) {
		return errors.New("not a " + what + " pack id")
	}
	root, err := packsDir(kind)
	if err != nil {
		return err
	}
	// RemoveAll does not follow a symlink at its last element, but it does follow the folders above it: resolve the
	// pack folder so a linked config folder still only loses the pack inside it.
	real, err := filepath.EvalSymlinks(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return os.RemoveAll(filepath.Join(real, id))
}

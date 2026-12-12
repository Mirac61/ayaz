package app

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The start page's own picture is copied to <config>/background.<ext>, so it survives the original moving and the
// frontend never names a path to read.
var backgroundTypes = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}

// A fixed order, so when two extensions are present the same one wins every time (a map would iterate at random).
var backgroundExts = []string{".png", ".jpg", ".jpeg", ".webp"}

const maxBackground = 20 << 20

// readBackground reads one stored picture as a data URL, "" when it is absent. An oversized file is reported, not
// base64-encoded into the WebView.
func readBackground(path, mime string) (string, error) {
	st, err := os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if st.Size() > maxBackground {
		return "", errors.New("the picture is larger than 20 MB")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b), nil
}

// Background returns the picture as a data URL, "" if there is none.
func (ConfigService) Background() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	for _, ext := range backgroundExts {
		data, err := readBackground(filepath.Join(dir, "background"+ext), backgroundTypes[ext])
		if err != nil || data != "" {
			return data, err
		}
	}
	return "", nil
}

// ChooseBackground asks for a picture and takes it over. false: the dialog was cancelled.
func (ConfigService) ChooseBackground() (bool, error) {
	a := application.Get()
	if a == nil || a.Dialog == nil {
		return false, errors.New("no dialog support")
	}
	file, err := a.Dialog.OpenFile().CanChooseFiles(true).CanChooseDirectories(false).
		AddFilter("Images", "*.png;*.jpg;*.jpeg;*.webp").SetTitle("Start page picture").PromptForSingleSelection()
	if err != nil || file == "" {
		return false, err
	}
	return true, setBackground(file)
}

// RemoveBackground goes back to the plain night sky.
func (ConfigService) RemoveBackground() error {
	dir, err := configDir()
	if err != nil {
		return err
	}
	for _, ext := range backgroundExts {
		if err := os.Remove(filepath.Join(dir, "background"+ext)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// setBackground reads and checks the new picture before the old one goes.
func setBackground(file string) error {
	ext := strings.ToLower(filepath.Ext(file))
	if backgroundTypes[ext] == "" {
		return errors.New("not a PNG, JPEG or WebP picture")
	}
	st, err := os.Stat(file)
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Size() > maxBackground {
		return errors.New("the picture must be a file of at most 20 MB")
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	dir, err := configDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	// Atomically, so a failed write leaves the old picture in place even with the same extension.
	if err := writeAtomic(filepath.Join(dir, "background"+ext), b); err != nil {
		return err
	}
	for _, other := range backgroundExts {
		if other == ext {
			continue
		}
		if err := os.Remove(filepath.Join(dir, "background"+other)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// A theme can carry its own picture for the transparent preview under <config>/theme-backgrounds. Pack IDs keep their
// original filenames; settings-defined names use a hash. The preview reads it; the window itself does not yet draw it.
func themeBackgroundDir() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "theme-backgrounds"), nil
}

// Pack names keep their original filenames for compatibility. Settings-defined names are arbitrary strings, so hash
// them before using them as path components.
func themeBackgroundKey(id string) (string, error) {
	if id == "" {
		return "", errors.New("not a theme name")
	}
	if packID.MatchString(id) {
		return id, nil
	}
	sum := sha256.Sum256([]byte(id))
	return "settings-" + hex.EncodeToString(sum[:]), nil
}

// ThemeBackground returns the picture of one theme as a data URL, "" if it has none.
func (ConfigService) ThemeBackground(id string) (string, error) {
	key, err := themeBackgroundKey(id)
	if err != nil {
		return "", err
	}
	root, err := themeBackgroundDir()
	if err != nil {
		return "", err
	}
	for _, ext := range backgroundExts {
		data, err := readBackground(filepath.Join(root, key+ext), backgroundTypes[ext])
		if err != nil || data != "" {
			return data, err
		}
	}
	return "", nil
}

// ChooseThemeBackground asks for a picture for one theme's preview. false: the dialog was cancelled.
func (ConfigService) ChooseThemeBackground(id string) (bool, error) {
	if _, err := themeBackgroundKey(id); err != nil {
		return false, errors.New("not a theme name")
	}
	a := application.Get()
	if a == nil || a.Dialog == nil {
		return false, errors.New("no dialog support")
	}
	file, err := a.Dialog.OpenFile().CanChooseFiles(true).CanChooseDirectories(false).
		AddFilter("Images", "*.png;*.jpg;*.jpeg;*.webp").SetTitle("Picture behind this theme's preview").PromptForSingleSelection()
	if err != nil || file == "" {
		return false, err
	}
	return true, setThemeBackground(id, file)
}

// RemoveThemeBackground drops the picture of one theme; the generated horizon takes over again.
func (ConfigService) RemoveThemeBackground(id string) error {
	key, err := themeBackgroundKey(id)
	if err != nil {
		return err
	}
	root, err := themeBackgroundDir()
	if err != nil {
		return err
	}
	for _, ext := range backgroundExts {
		if err := os.Remove(filepath.Join(root, key+ext)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// setThemeBackground reads and checks the picture before the old one goes.
func setThemeBackground(id, file string) error {
	key, err := themeBackgroundKey(id)
	if err != nil {
		return err
	}
	ext := strings.ToLower(filepath.Ext(file))
	if backgroundTypes[ext] == "" {
		return errors.New("not a PNG, JPEG or WebP picture")
	}
	st, err := os.Stat(file)
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Size() > maxBackground {
		return errors.New("the picture must be a file of at most 20 MB")
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	root, err := themeBackgroundDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	// Atomically, so a failed write leaves the old picture in place even with the same extension.
	if err := writeAtomic(filepath.Join(root, key+ext), b); err != nil {
		return err
	}
	for _, other := range backgroundExts {
		if other == ext {
			continue
		}
		if err := os.Remove(filepath.Join(root, key+other)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

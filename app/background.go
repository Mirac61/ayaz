package app

import (
	"encoding/base64"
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

const maxBackground = 20 << 20

// Background returns the picture as a data URL, "" if there is none.
func (ConfigService) Background() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	for ext, mime := range backgroundTypes {
		b, err := os.ReadFile(filepath.Join(dir, "background"+ext))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b), nil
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
	for ext := range backgroundTypes {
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
	// the new one first, so a failed write leaves the old picture in place
	if err := os.WriteFile(filepath.Join(dir, "background"+ext), b, 0o644); err != nil {
		return err
	}
	for other := range backgroundTypes {
		if other == ext {
			continue
		}
		if err := os.Remove(filepath.Join(dir, "background"+other)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// A theme can carry its own picture for the transparent window: <config>/theme-backgrounds/<theme>.<ext>. It is kept
// apart from the start page's background, which stays one for the whole app.
func themeBackgroundDir() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "theme-backgrounds"), nil
}

// ThemeBackground returns the picture of one theme as a data URL, "" if it has none.
func (ConfigService) ThemeBackground(id string) (string, error) {
	if !packID.MatchString(id) {
		return "", errors.New("not a theme name")
	}
	root, err := themeBackgroundDir()
	if err != nil {
		return "", err
	}
	for ext, mime := range backgroundTypes {
		b, err := os.ReadFile(filepath.Join(root, id+ext))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b), nil
	}
	return "", nil
}

// ChooseThemeBackground asks for a picture for one theme. false: the dialog was cancelled.
func (ConfigService) ChooseThemeBackground(id string) (bool, error) {
	if !packID.MatchString(id) {
		return false, errors.New("not a theme name")
	}
	a := application.Get()
	if a == nil || a.Dialog == nil {
		return false, errors.New("no dialog support")
	}
	file, err := a.Dialog.OpenFile().CanChooseFiles(true).CanChooseDirectories(false).
		AddFilter("Images", "*.png;*.jpg;*.jpeg;*.webp").SetTitle("Picture behind this theme").PromptForSingleSelection()
	if err != nil || file == "" {
		return false, err
	}
	return true, setThemeBackground(id, file)
}

// RemoveThemeBackground drops the picture of one theme; the generated horizon takes over again.
func (ConfigService) RemoveThemeBackground(id string) error {
	if !packID.MatchString(id) {
		return errors.New("not a theme name")
	}
	root, err := themeBackgroundDir()
	if err != nil {
		return err
	}
	for ext := range backgroundTypes {
		if err := os.Remove(filepath.Join(root, id+ext)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// setThemeBackground reads and checks the picture before the old one goes.
func setThemeBackground(id, file string) error {
	if !packID.MatchString(id) {
		return errors.New("not a theme name")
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
	// the new one first, so a failed write leaves the old picture in place
	if err := os.WriteFile(filepath.Join(root, id+ext), b, 0o644); err != nil {
		return err
	}
	for other := range backgroundTypes {
		if other == ext {
			continue
		}
		if err := os.Remove(filepath.Join(root, id+other)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

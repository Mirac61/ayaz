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

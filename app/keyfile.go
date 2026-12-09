package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// Where there is no system keychain (Windows, a Linux without secret-tool) the key is a file of its own in the config
// folder, readable by the user only (0600; on Windows the user profile's access rules do the same). It is never part of
// settings.json, so it doesn't travel with dotfiles or into git.
const keyFileName = "agent-key"

func keyFilePath() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, keyFileName), nil
}

func keyFileSet(secret string) error {
	p, err := keyFilePath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	// a file that was there with wider rights is replaced, not rewritten in place
	_ = os.Remove(p)
	return os.WriteFile(p, []byte(secret), 0o600)
}

func keyFileGet() (string, error) {
	p, err := keyFilePath()
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	if s := strings.TrimSpace(string(b)); s != "" {
		return s, nil
	}
	return "", errors.New("empty key file")
}

func keyFileClear() error {
	p, err := keyFilePath()
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

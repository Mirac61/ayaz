//go:build darwin

package app

import (
	"errors"
	"strings"
)

// keychainError names what the keychain tool said, without the secret: the tools don't echo it, and only the first
// line is kept.
func keychainError(out []byte, err error) error {
	line, _, _ := strings.Cut(strings.TrimSpace(string(out)), "\n")
	if line == "" {
		return err
	}
	return errors.New("keychain: " + line)
}

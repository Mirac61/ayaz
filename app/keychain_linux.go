package app

import (
	"os/exec"
	"strings"
)

// The Secret Service through secret-tool (libsecret). A key goes in on stdin.
func keychainSet(service, account, secret string) error {
	if _, err := exec.LookPath("secret-tool"); err != nil {
		return ErrNoKeychain
	}
	cmd := exec.Command("secret-tool", "store", "--label=Ayaz agent", "service", service, "account", account)
	cmd.Stdin = strings.NewReader(secret)
	if out, err := cmd.CombinedOutput(); err != nil {
		return keychainError(out, err)
	}
	return nil
}

func keychainGet(service, account string) (string, error) {
	if _, err := exec.LookPath("secret-tool"); err != nil {
		return "", ErrNoKeychain
	}
	out, err := exec.Command("secret-tool", "lookup", "service", service, "account", account).Output()
	if err != nil || len(out) == 0 {
		return "", ErrNoKeychain
	}
	return strings.TrimSpace(string(out)), nil
}

func keychainClear(service, account string) error {
	if _, err := exec.LookPath("secret-tool"); err != nil {
		return ErrNoKeychain
	}
	return exec.Command("secret-tool", "clear", "service", service, "account", account).Run()
}

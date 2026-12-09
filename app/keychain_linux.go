package app

import (
	"os/exec"
	"strings"
)

// The Secret Service through secret-tool (libsecret), when it is installed and a keyring answers; else the key file.
// A key goes in on stdin.
func keychainSet(service, account, secret string) error {
	if _, err := exec.LookPath("secret-tool"); err == nil {
		cmd := exec.Command("secret-tool", "store", "--label=Ayaz agent", "service", service, "account", account)
		cmd.Stdin = strings.NewReader(secret)
		if cmd.Run() == nil {
			_ = keyFileClear() // one place only
			return nil
		}
	}
	return keyFileSet(secret)
}

func keychainGet(service, account string) (string, error) {
	if _, err := exec.LookPath("secret-tool"); err == nil {
		if out, err := exec.Command("secret-tool", "lookup", "service", service, "account", account).Output(); err == nil && len(out) > 0 {
			return strings.TrimSpace(string(out)), nil
		}
	}
	return keyFileGet()
}

func keychainClear(service, account string) error {
	if _, err := exec.LookPath("secret-tool"); err == nil {
		_ = exec.Command("secret-tool", "clear", "service", service, "account", account).Run()
	}
	return keyFileClear()
}

// keyPlace says where the key is kept here.
func keyPlace() string {
	if _, err := exec.LookPath("secret-tool"); err == nil {
		return "keychain"
	}
	return "file"
}

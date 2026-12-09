package app

import (
	"os/exec"
	"strings"
)

// The macOS keychain through the security tool. A key goes in on stdin (security -i), not on the command line, where
// every process of the user could read it.
func keychainSet(service, account, secret string) error {
	cmd := exec.Command("security", "-i")
	cmd.Stdin = strings.NewReader(`add-generic-password -U -s "` + service + `" -a "` + account + `" -w "` + secret + "\"\n")
	if out, err := cmd.CombinedOutput(); err != nil {
		return keychainError(out, err)
	}
	return nil
}

func keychainGet(service, account string) (string, error) {
	out, err := exec.Command("security", "find-generic-password", "-s", service, "-a", account, "-w").Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func keychainClear(service, account string) error {
	out, err := exec.Command("security", "delete-generic-password", "-s", service, "-a", account).CombinedOutput()
	if err != nil && !strings.Contains(string(out), "could not be found") {
		return keychainError(out, err)
	}
	return nil
}

func keyPlace() string { return "keychain" }

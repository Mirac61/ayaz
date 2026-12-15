//go:build !darwin && !linux

package app

// No system keychain is used here: the key is a file of its own in the config folder.
func keychainSet(service, account, secret string) error {
	return keyFileSetAs(keyFileFor(account), secret)
}

func keychainGet(service, account string) (string, error) { return keyFileGetAs(keyFileFor(account)) }

func keychainClear(service, account string) error { return keyFileClearAs(keyFileFor(account)) }

func keyPlace() string { return "file" }

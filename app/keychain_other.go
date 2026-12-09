//go:build !darwin && !linux

package app

// No system keychain is used here: the key is a file of its own in the config folder.
func keychainSet(service, account, secret string) error { return keyFileSet(secret) }

func keychainGet(service, account string) (string, error) { return keyFileGet() }

func keychainClear(service, account string) error { return keyFileClear() }

func keyPlace() string { return "file" }

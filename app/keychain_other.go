//go:build !darwin && !linux

package app

func keychainSet(service, account, secret string) error { return ErrNoKeychain }

func keychainGet(service, account string) (string, error) { return "", ErrNoKeychain }

func keychainClear(service, account string) error { return nil }

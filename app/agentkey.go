package app

import (
	"errors"
	"regexp"
)

// The API key of the coding agent's account lives in the system keychain (or, without one, a file of its own), never in
// settings.json. The frontend can set,
// ask for and remove it, but not read it: Go hands it to the agent's process.
const (
	keychainService = "ayaz agent"
	keychainAccount = "anthropic"
)

// An API key is letters, digits, "-", "_" and ".": anything else is refused, so it can't break out of a command line.
var keyPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{8,300}$`)

// AgentKeySet stores the key in the keychain.
func (ConfigService) AgentKeySet(key string) error {
	if !keyPattern.MatchString(key) {
		return errors.New("that doesn't look like an API key")
	}
	return keychainSet(keychainService, keychainAccount, key)
}

// AgentKeyHas reports whether a key is stored.
func (ConfigService) AgentKeyHas() bool {
	_, err := keychainGet(keychainService, keychainAccount)
	return err == nil
}

// AgentKeyPlace says where the key is kept: "keychain" (the system's) or "file" (one in the config folder that only the
// user can read).
func (ConfigService) AgentKeyPlace() string {
	return keyPlace()
}

// AgentKeyClear removes the key; none stored is fine.
func (ConfigService) AgentKeyClear() error {
	return keychainClear(keychainService, keychainAccount)
}

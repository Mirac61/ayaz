package app

import (
	"errors"
	"regexp"
)

// The API key of the coding agent's account lives in the system keychain, never in settings.json. The frontend can set,
// ask for and remove it, but not read it: Go hands it to the agent's process.
const (
	keychainService = "ayaz agent"
	keychainAccount = "anthropic"
)

// ErrNoKeychain means this system has no keychain Ayaz can use (set ANTHROPIC_API_KEY in the environment instead).
var ErrNoKeychain = errors.New("no keychain available on this system: set ANTHROPIC_API_KEY in your environment")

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

// AgentKeyClear removes the key; none stored is fine.
func (ConfigService) AgentKeyClear() error {
	return keychainClear(keychainService, keychainAccount)
}

//go:build !server

package app

// a variable, so the test covers both builds
var (
	serverBuild       = false
	serverIdleTracker *IdleTracker
)

// InitServerAuth is a no-op in desktop builds.
func InitServerAuth() error {
	return nil
}

// ConfigureServerIdle is a no-op in desktop builds.
func ConfigureServerIdle(func() bool, func()) {}

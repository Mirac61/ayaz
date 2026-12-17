//go:build server

package app

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"os"
	"time"
)

const defaultServerIdleTimeout = 10 * time.Minute

var (
	serverBuild       = true
	serverIdleTracker *IdleTracker
)

// InitServerAuth configures localhost-only binding (unless AYAZ_ALLOW_NONLOCAL=1),
// a port (random free port if WAILS_SERVER_PORT is unset), and the session token
// for the server build. It prints AYAZ_URL once to stdout.
func InitServerAuth() error {
	host := os.Getenv("WAILS_SERVER_HOST")
	allowNonLocal := os.Getenv("AYAZ_ALLOW_NONLOCAL") == "1"
	switch {
	case host == "":
		host = "127.0.0.1"
	case host != "127.0.0.1" && !allowNonLocal:
		log.Printf("warning: ignoring WAILS_SERVER_HOST=%q without AYAZ_ALLOW_NONLOCAL=1, binding to 127.0.0.1", host)
		host = "127.0.0.1"
	case host != "127.0.0.1":
		log.Printf("warning: binding server to %q (AYAZ_ALLOW_NONLOCAL=1); expose only on trusted networks", host)
	}
	if err := os.Setenv("WAILS_SERVER_HOST", host); err != nil {
		return fmt.Errorf("set WAILS_SERVER_HOST: %w", err)
	}

	port := os.Getenv("WAILS_SERVER_PORT")
	if port == "" {
		ln, err := net.Listen("tcp", net.JoinHostPort(host, "0"))
		if err != nil {
			return fmt.Errorf("pick free port: %w", err)
		}
		port = fmt.Sprintf("%d", ln.Addr().(*net.TCPAddr).Port)
		_ = ln.Close()
		if err := os.Setenv("WAILS_SERVER_PORT", port); err != nil {
			return fmt.Errorf("set WAILS_SERVER_PORT: %w", err)
		}
	}

	token := os.Getenv("AYAZ_SERVER_TOKEN")
	if token == "" {
		var buf [32]byte
		if _, err := rand.Read(buf[:]); err != nil {
			return fmt.Errorf("generate server token: %w", err)
		}
		token = hex.EncodeToString(buf[:])
	}
	serverToken = token
	idleTimeout := defaultServerIdleTimeout
	if raw := os.Getenv("AYAZ_IDLE_TIMEOUT"); raw != "" {
		if d, err := time.ParseDuration(raw); err == nil && d > 0 {
			idleTimeout = d
		}
	}
	serverIdleTracker = NewIdleTracker(idleTimeout, func() {
		log.Printf("no active clients for %s, shutting down", idleTimeout)
		os.Exit(0)
	})
	fmt.Printf("AYAZ_URL=http://%s/?token=%s\n", net.JoinHostPort(host, port), token)
	return nil
}

// ConfigureServerIdle wires active-session checks and graceful shutdown into the server idle tracker.
func ConfigureServerIdle(busy func() bool, shutdown func()) {
	if serverIdleTracker == nil {
		return
	}
	serverIdleTracker.SetBusyCheck(busy)
	if shutdown != nil {
		timeout := serverIdleTracker.timeout
		serverIdleTracker.SetOnIdle(func() {
			log.Printf("no active clients or running sessions for %s, shutting down", timeout)
			shutdown()
		})
	}
}

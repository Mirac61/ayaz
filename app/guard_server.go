//go:build server

package app

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"os"
)

var serverBuild = true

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
	fmt.Printf("AYAZ_URL=http://%s/?token=%s\n", net.JoinHostPort(host, port), token)
	return nil
}

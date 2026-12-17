package app

import (
	"context"
	"errors"
	"log"
	"strings"

	"github.com/Mirac61/ayaz/internal/acp"
	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/wailsapp/wails/v3/pkg/application"
)

type acpConfig struct {
	WS      string `json:"ws"`
	Command string `json:"command"`
	// how the agent signs in: "login" (its own account login: no API key from the environment), "apikey" (the key in
	// the keychain) or "" (leave the environment as it is)
	Auth string `json:"auth"`
}

// agentEnv is the environment change for an agent's sign-in method. With "apikey" and no key stored, the environment's
// own ANTHROPIC_API_KEY, if any, stays.
func agentEnv(auth string) acp.Options {
	switch auth {
	case "login":
		return acp.Options{Unset: []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"}}
	case "apikey":
		if key, err := keychainGet(keychainService, keychainAccount); err == nil && key != "" {
			return acp.Options{Env: []string{"ANTHROPIC_API_KEY=" + key}, Unset: []string{"ANTHROPIC_AUTH_TOKEN"}}
		}
	}
	return acp.Options{}
}

// HandleACP serves one agent per "acp" stream connection: the configured command runs in the workspace's root and
// bare JSON-RPC messages travel in both directions (Go adds and strips the newline framing). The agent ends with the
// stream, the workspace or the app.
func (s *WorkspaceService) HandleACP(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()
	var cfg acpConfig
	if err := c.ReceiveJSON(&cfg); err != nil || strings.TrimSpace(cfg.Command) == "" {
		return
	}
	w, err := s.reg.Get(cfg.WS)
	if err != nil {
		return
	}
	a, err := acp.StartWith(w.Root, proc.Shell(), acp.Direct(c.Context(), w.Root, proc.Shell(), cfg.Command), agentEnv(cfg.Auth))
	if errors.Is(err, acp.ErrNotFound) {
		emitLsp(LspStatus{WS: cfg.WS, Lang: "agent", State: "missing", Command: strings.Fields(cfg.Command)[0]})
		return
	}
	if err != nil {
		log.Println("acp:", err)
		return
	}
	defer a.Close()
	if !s.trackServer(a, cfg.WS, true) { // the workspace closed while the agent started
		return
	}
	defer s.trackServer(a, cfg.WS, false)
	// A Send stuck on a full pipe never reaches Receive again; the closing stream ends the agent instead.
	go closeWhenDone(c.Context(), a)

	go func() {
		for {
			msg, err := a.Recv()
			if err == nil {
				err = c.Send(msg)
			}
			if err != nil {
				c.Close() // the agent ended: tell the frontend
				return
			}
		}
	}()
	for {
		f, err := c.Receive()
		if err != nil || a.Send(f) != nil {
			return
		}
	}
}

// closeWhenDone ends srv once ctx is done (the stream closed). That unblocks a Send stuck on a pipe the agent
// doesn't read, which is why the receive loop can't do it.
func closeWhenDone(ctx context.Context, srv closer) {
	<-ctx.Done()
	srv.Close()
}

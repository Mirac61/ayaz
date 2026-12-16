package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Ghost completion through any OpenAI-compatible fill-in-the-middle endpoint (Ollama, Codestral, ...). The request goes
// out from Go so the API key never reaches the webview: the frontend can set, ask for and remove it, not read it.
const (
	ghostKeychainService = "ayaz ghost"
	ghostKeychainAccount = "openai-compatible"
	ghostBefore          = 4000 // characters of context before the cursor
	ghostAfter           = 1000 // ... and after it
	ghostMaxTokens       = 64
	ghostTimeout         = 3 * time.Second
	ghostMaxReply        = 1 << 20
)

// GhostRequest is what the editor sends: the text around the cursor and the configured endpoint and model.
type GhostRequest struct {
	Prefix   string `json:"prefix"`
	Suffix   string `json:"suffix"`
	Endpoint string `json:"endpoint"`
	Model    string `json:"model"`
}

// GhostReply is the suggestion ("" for none). Notice is set at most once per session, when the provider first fails, so
// the editor can say so once instead of on every keystroke.
type GhostReply struct {
	Text   string `json:"text"`
	Notice string `json:"notice,omitempty"`
}

type GhostService struct {
	mu        sync.Mutex
	cancel    context.CancelFunc // of the request in flight; a newer request replaces it
	notified  bool
	client    *http.Client
	timeout   time.Duration
	read      func() string // the stored secret, "" for none
	keyLoaded bool          // the keychain is asked once, not on every pause in typing
	keyOrigin string
	key       string
}

func NewGhostService() *GhostService {
	// no redirects: the key must only go where the check in Suggest allowed it
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &GhostService{client: &http.Client{CheckRedirect: noRedirect}, timeout: ghostTimeout, read: func() string {
		secret, _ := keychainGet(ghostKeychainService, ghostKeychainAccount)
		return secret
	}}
}

// The stored secret is "origin key" (an origin is scheme://host[:port]): it fits the keychain's single value, and a key
// only ever belongs to the provider it was saved for.
var originPattern = regexp.MustCompile(`^https?://[a-z0-9.:\[\]-]+$`)

func ghostOrigin(u *url.URL) string { return u.Scheme + "://" + strings.ToLower(u.Host) }

// GhostKeySet stores the key in the keychain, bound to the endpoint's origin: no other endpoint ever receives it.
func (s *GhostService) GhostKeySet(endpoint, key string) error {
	if !keyPattern.MatchString(key) {
		return errors.New("that doesn't look like an API key")
	}
	u, _, err := ghostTarget(endpoint)
	if err != nil || !originPattern.MatchString(ghostOrigin(u)) {
		return errors.New("that doesn't look like an endpoint")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keyLoaded = false
	return keychainSet(ghostKeychainService, ghostKeychainAccount, ghostOrigin(u)+" "+key)
}

// GhostKeyHas reports whether a key is stored for this endpoint's origin; a key saved for another provider doesn't count,
// since Suggest would not send it.
func (s *GhostService) GhostKeyHas(endpoint string) bool {
	u, _, err := ghostTarget(endpoint)
	if err != nil {
		return false
	}
	origin, key := s.storedKey()
	return key != "" && origin == ghostOrigin(u)
}

// GhostKeyClear removes the key; none stored is fine.
func (s *GhostService) GhostKeyClear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keyLoaded = false
	return keychainClear(ghostKeychainService, ghostKeychainAccount)
}

// storedKey returns the key and the origin it is bound to, ("", "") for none. The answer, a failed read included, is kept
// until the next set or clear.
func (s *GhostService) storedKey() (origin, key string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.keyLoaded {
		s.keyOrigin, s.key = "", ""
		if o, k, ok := strings.Cut(strings.TrimSpace(s.read()), " "); ok {
			s.keyOrigin, s.key = o, k
		}
		s.keyLoaded = true
	}
	return s.keyOrigin, s.key
}

// Suggest asks the endpoint to fill in between Prefix and Suffix. Any failure is "no suggestion", never an error, so a
// slow or stopped server can't flood the editor with toasts. A newer request cancels the one in flight.
func (s *GhostService) Suggest(req GhostRequest) GhostReply {
	target, local, err := ghostTarget(req.Endpoint)
	if err != nil || strings.TrimSpace(req.Model) == "" {
		return s.failed("Ghost completion: check the endpoint and model in the settings.")
	}
	// the key goes only to the origin it was saved for, and never over plain http to another machine
	origin, key := s.storedKey()
	if key != "" && origin != ghostOrigin(target) {
		key = ""
	}
	if key != "" && target.Scheme != "https" && !local {
		return s.failed("Ghost completion: an endpoint with an API key must use https.")
	}

	ctx, cancel := context.WithTimeout(context.Background(), s.timeout)
	defer cancel()
	s.mu.Lock()
	if s.cancel != nil {
		s.cancel()
	}
	s.cancel = cancel
	s.mu.Unlock()
	// a request replaced by a newer one is not a failure and must not use up the session's one notice
	fail := func(notice string) GhostReply {
		if ctx.Err() == context.Canceled {
			return GhostReply{}
		}
		return s.failed(notice)
	}

	body, _ := json.Marshal(map[string]any{
		"model":       req.Model,
		"prompt":      tail(req.Prefix, ghostBefore),
		"suffix":      head(req.Suffix, ghostAfter),
		"max_tokens":  ghostMaxTokens,
		"temperature": 0,
		"stream":      false,
	})
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(), bytes.NewReader(body))
	if err != nil {
		return fail("Ghost completion: check the endpoint in the settings.")
	}
	hr.Header.Set("Content-Type", "application/json")
	if key != "" {
		hr.Header.Set("Authorization", "Bearer "+key)
	}
	resp, err := s.client.Do(hr)
	if err != nil {
		return fail("Ghost completion: the provider did not answer.")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fail("Ghost completion: the provider refused the request.")
	}
	var out struct {
		Choices []struct {
			Text    string `json:"text"`
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, ghostMaxReply)).Decode(&out) != nil || len(out.Choices) == 0 {
		return fail("Ghost completion: the provider sent an unexpected answer.")
	}
	text := out.Choices[0].Text
	if text == "" {
		text = out.Choices[0].Message.Content // Codestral's FIM endpoint answers like a chat
	}
	return GhostReply{Text: text}
}

// Cancel aborts any in-flight suggestion request.
func (s *GhostService) Cancel() {
	s.mu.Lock()
	cancel := s.cancel
	s.cancel = nil
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// failed gives "no suggestion" and, the first time only, the reason.
func (s *GhostService) failed(notice string) GhostReply {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.notified {
		return GhostReply{}
	}
	s.notified = true
	return GhostReply{Notice: notice}
}

// ghostTarget checks the endpoint (http or https, a host) and completes the path: a bare server gets /v1/completions,
// a path that already ends in /completions is kept (Codestral's /v1/fim/completions). local says it is this machine.
func ghostTarget(endpoint string) (*url.URL, bool, error) {
	u, err := url.Parse(strings.TrimSpace(endpoint))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil {
		return nil, false, errors.New("bad endpoint")
	}
	switch p := strings.TrimRight(u.Path, "/"); {
	case strings.HasSuffix(p, "/completions"):
		u.Path = p
	case strings.HasSuffix(p, "/v1"):
		u.Path = p + "/completions" // the usual OpenAI-style base URL
	default:
		u.Path = p + "/v1/completions"
	}
	u.RawQuery, u.Fragment = "", ""
	ip := net.ParseIP(u.Hostname())
	return u, u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback()), nil
}

// tail keeps the last n characters of s, head the first n, never cutting a character in two.
func tail(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[len(r)-n:])
}

func head(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

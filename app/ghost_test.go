package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// testGhost is a service whose stored key (none for "") is bound to origin.
func testGhost(origin, key string) *GhostService {
	s := NewGhostService()
	s.read = func() string {
		if key == "" {
			return ""
		}
		return origin + " " + key
	}
	return s
}

func TestGhostSuggestSendsContextAndKeyInHeaderOnly(t *testing.T) {
	var got map[string]any
	var auth, raw string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		if r.URL.Path != "/v1/completions" {
			t.Errorf("path %q", r.URL.Path)
		}
		var sb strings.Builder
		buf := make([]byte, 4096)
		for {
			n, err := r.Body.Read(buf)
			sb.Write(buf[:n])
			if err != nil {
				break
			}
		}
		raw = sb.String()
		_ = json.Unmarshal([]byte(raw), &got)
		_, _ = w.Write([]byte(`{"choices":[{"text":"return a + b"}]}`))
	}))
	defer srv.Close()

	rep := testGhost(srv.URL, "sk-secret-1234").Suggest(GhostRequest{Prefix: "func add(a, b int) int {\n\t", Suffix: "\n}", Endpoint: srv.URL, Model: "qwen"})
	if rep.Text != "return a + b" || rep.Notice != "" {
		t.Fatalf("reply %+v", rep)
	}
	if got["max_tokens"] != float64(ghostMaxTokens) {
		t.Fatalf("max_tokens %v", got["max_tokens"])
	}
	if got["prompt"] != "func add(a, b int) int {\n\t" || got["suffix"] != "\n}" || got["model"] != "qwen" {
		t.Fatalf("body %v", got)
	}
	if auth != "Bearer sk-secret-1234" {
		t.Fatalf("auth %q", auth)
	}
	if strings.Contains(raw, "sk-secret") {
		t.Fatal("the key must not be in the body")
	}
}

func TestGhostSuggestNoKeyNoHeaderAndFimChatAnswer(t *testing.T) {
	var auth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		if r.URL.Path != "/v1/fim/completions" {
			t.Errorf("a path ending in /completions is kept, got %q", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"x := 1"}}]}`))
	}))
	defer srv.Close()
	rep := testGhost("", "").Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL + "/v1/fim/completions", Model: "m"})
	if rep.Text != "x := 1" || auth != "" {
		t.Fatalf("reply %+v auth %q", rep, auth)
	}
}

func TestGhostSuggestCutsContext(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"choices":[{"text":"ok"}]}`))
	}))
	defer srv.Close()
	pre := strings.Repeat("ä", 5000)
	suf := strings.Repeat("ö", 2000)
	testGhost("", "").Suggest(GhostRequest{Prefix: pre, Suffix: suf, Endpoint: srv.URL, Model: "m"})
	if n := len([]rune(got["prompt"].(string))); n != ghostBefore {
		t.Fatalf("prompt has %d characters", n)
	}
	if n := len([]rune(got["suffix"].(string))); n != ghostAfter {
		t.Fatalf("suffix has %d characters", n)
	}
}

func TestGhostFailuresGiveNoSuggestionAndOneNoticePerSession(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "boom", http.StatusInternalServerError)
	}))
	defer srv.Close()
	s := testGhost("", "")
	req := GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"}
	first := s.Suggest(req)
	if first.Text != "" || first.Notice == "" {
		t.Fatalf("the first failure says so once: %+v", first)
	}
	for i := 0; i < 5; i++ {
		if r := s.Suggest(req); r != (GhostReply{}) {
			t.Fatalf("no notice per keystroke: %+v", r)
		}
	}
}

func TestGhostTimeoutIsNoSuggestion(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	s := testGhost("", "")
	s.timeout = 50 * time.Millisecond
	start := time.Now()
	rep := s.Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"})
	if rep.Text != "" || rep.Notice == "" || time.Since(start) > 2*time.Second {
		t.Fatalf("reply %+v after %v", rep, time.Since(start))
	}
}

func TestGhostDoesNotFollowRedirects(t *testing.T) {
	var hits atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1) }))
	defer target.Close()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer srv.Close()
	rep := testGhost(srv.URL, "sk-secret-1234").Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"})
	if rep.Text != "" || hits.Load() != 0 {
		t.Fatalf("reply %+v, redirect target hit %d times", rep, hits.Load())
	}
}

func TestGhostServerDownIsNoSuggestion(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	rep := testGhost("", "").Suggest(GhostRequest{Prefix: "a", Endpoint: url, Model: "m"})
	if rep.Text != "" || rep.Notice == "" {
		t.Fatalf("reply %+v", rep)
	}
}

func TestGhostNewerRequestCancelsTheOlder(t *testing.T) {
	var calls atomic.Int32
	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body) // the server notices a closed connection only after the body is read
		if calls.Add(1) == 1 {
			close(started)
			<-r.Context().Done()
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"text":"new"}]}`))
	}))
	defer srv.Close()
	s := testGhost("", "")
	old := make(chan GhostReply, 1)
	go func() { old <- s.Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"}) }()
	<-started
	if rep := s.Suggest(GhostRequest{Prefix: "ab", Endpoint: srv.URL, Model: "m"}); rep.Text != "new" {
		t.Fatalf("reply %+v", rep)
	}
	select {
	case rep := <-old:
		if rep != (GhostReply{}) {
			t.Fatalf("a replaced request is silent: %+v", rep)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the older request was not cancelled")
	}
}

func TestGhostEndpointChecks(t *testing.T) {
	for _, bad := range []string{"", "ftp://x", "file:///etc/passwd", "http://", "http://user:pw@host", "not a url", "javascript:alert(1)"} {
		if _, _, err := ghostTarget(bad); err == nil {
			t.Errorf("%q must be refused", bad)
		}
	}
	u, local, err := ghostTarget("http://localhost:11434/")
	if err != nil || !local || u.String() != "http://localhost:11434/v1/completions" {
		t.Fatalf("%v %v %v", u, local, err)
	}
	if u, _, _ := ghostTarget("http://localhost:11434/v1"); u.Path != "/v1/completions" {
		t.Errorf("a base URL ending in /v1 gets /completions, got %q", u.Path)
	}
	if _, local, _ := ghostTarget("http://127.0.0.1:11434"); !local {
		t.Error("127.0.0.1 is local")
	}
	if _, local, _ := ghostTarget("http://example.com"); local {
		t.Error("example.com is not local")
	}
}

func TestGhostKeyNeverGoesOverPlainHttpToAnotherHost(t *testing.T) {
	rep := testGhost("http://example.invalid", "sk-secret-1234").Suggest(GhostRequest{Prefix: "a", Endpoint: "http://example.invalid", Model: "m"})
	if rep.Text != "" || !strings.Contains(rep.Notice, "https") {
		t.Fatalf("reply %+v", rep)
	}
}

func TestGhostKeyStore(t *testing.T) {
	if runtime.GOOS == "darwin" {
		t.Skip("would write to the real keychain")
	}
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	t.Setenv("PATH", t.TempDir()) // no secret-tool: the key file
	s := NewGhostService()
	const endpoint = "https://codestral.mistral.ai/v1/fim/completions"
	if err := s.GhostKeySet(endpoint, "bad key!"); err == nil {
		t.Fatal("a malformed key must be refused")
	}
	if err := s.GhostKeySet("not an endpoint", "sk-ghost_1234"); err == nil {
		t.Fatal("a malformed endpoint must be refused")
	}
	if s.GhostKeyHas(endpoint) {
		t.Fatal("no key yet")
	}
	if err := (ConfigService{}).AgentKeySet("sk-agent_1234"); err != nil {
		t.Fatal(err)
	}
	if err := s.GhostKeySet(endpoint, "sk-ghost_1234"); err != nil {
		t.Fatal(err)
	}
	if !s.GhostKeyHas(endpoint) {
		t.Fatal("key stored")
	}
	if origin, key := s.storedKey(); origin != "https://codestral.mistral.ai" || key != "sk-ghost_1234" {
		t.Fatalf("stored %q %q", origin, key)
	}
	if err := s.GhostKeyClear(); err != nil || s.GhostKeyHas(endpoint) {
		t.Fatalf("cleared: %v", err)
	}
	if !(ConfigService{}).AgentKeyHas() {
		t.Fatal("clearing the ghost key must leave the agent's")
	}
}

func TestGhostKeyIsSentOnlyToItsOwnOrigin(t *testing.T) {
	var auth string
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"choices":[{"text":"ok"}]}`))
	}))
	defer other.Close()
	// the key was saved for another provider (e.g. Codestral); this endpoint (e.g. Ollama) gets none
	rep := testGhost("https://codestral.mistral.ai", "sk-secret-1234").Suggest(GhostRequest{Prefix: "a", Endpoint: other.URL, Model: "m"})
	if rep.Text != "ok" || auth != "" {
		t.Fatalf("reply %+v, auth %q", rep, auth)
	}
}

func TestGhostAsksTheKeychainOnce(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"choices":[{"text":"ok"}]}`))
	}))
	defer srv.Close()
	s := NewGhostService()
	var reads int
	s.read = func() string { reads++; return "" }
	for i := 0; i < 4; i++ {
		s.Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"})
	}
	if reads != 1 {
		t.Fatalf("keychain read %d times", reads)
	}
}

func TestGhostCancelledWhileReadingTheAnswerKeepsTheNotice(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush() // headers are out, the body never comes
			<-r.Context().Done()
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"text":"new"}]}`))
	}))
	defer srv.Close()
	s := testGhost("", "")
	// the replacing request starts only once the first one has its headers, so the cancel hits the body read
	gotHeaders := make(chan struct{})
	var once atomic.Bool
	s.client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		resp, err := http.DefaultTransport.RoundTrip(r)
		if err == nil && once.CompareAndSwap(false, true) {
			close(gotHeaders)
		}
		return resp, err
	})
	old := make(chan GhostReply, 1)
	go func() { old <- s.Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"}) }()
	<-gotHeaders
	if rep := s.Suggest(GhostRequest{Prefix: "ab", Endpoint: srv.URL, Model: "m"}); rep.Text != "new" {
		t.Fatalf("reply %+v", rep)
	}
	if rep := <-old; rep != (GhostReply{}) {
		t.Fatalf("a replaced request is silent: %+v", rep)
	}
	// the notice is still unused: a real failure gets it
	down := httptest.NewServer(http.NotFoundHandler())
	url := down.URL
	down.Close()
	if rep := s.Suggest(GhostRequest{Prefix: "a", Endpoint: url, Model: "m"}); rep.Notice == "" {
		t.Fatal("the replaced request used up the session's notice")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGhostKeyHasOnlyForItsOwnEndpoint(t *testing.T) {
	s := testGhost("https://codestral.mistral.ai", "sk-secret-1234")
	if !s.GhostKeyHas("https://codestral.mistral.ai/v1/fim/completions") {
		t.Error("the key belongs to this endpoint")
	}
	if s.GhostKeyHas("http://localhost:11434") {
		t.Error("a key saved for another origin is not this endpoint's")
	}
	if s.GhostKeyHas("not an endpoint") {
		t.Error("no key for a bad endpoint")
	}
	if testGhost("", "").GhostKeyHas("https://codestral.mistral.ai") {
		t.Error("no key stored")
	}
}

func TestGhostCancelAbortsInFlightSuggest(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	defer srv.Close()
	defer close(release)

	s := testGhost("", "")
	done := make(chan GhostReply, 1)
	go func() {
		done <- s.Suggest(GhostRequest{Prefix: "a", Endpoint: srv.URL, Model: "m"})
	}()
	<-started
	s.Cancel()
	if rep := <-done; rep.Text != "" || rep.Notice != "" {
		t.Fatalf("canceled request should be silent, got %+v", rep)
	}
}

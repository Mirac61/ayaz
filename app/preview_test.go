//go:build !windows

package app

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// previewProject is a workspace with one component, a fake node in the service and Ayaz's folders in temp dirs.
// launched reports whether the fake node has run.
func previewProject(t *testing.T) (s *WorkspaceService, ws, root string, launched func() bool) {
	t.Helper()
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	t.Setenv("HOME", t.TempDir()) // the script is written to the user's cache folder
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	root = t.TempDir()
	for _, name := range []string{"vite.config.ts", "src/My Button.tsx", "main.go"} {
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	node := filepath.Join(t.TempDir(), "node")
	body := "#!/bin/sh\ntouch \"$2/launched\"\necho 'READY http://127.0.0.1:1/__ayaz_preview'\ncat >/dev/null\n"
	if err := os.WriteFile(node, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	s = NewWorkspaceService(nil)
	s.previews.Node = func() (string, error) { return node, nil }
	info, err := s.Open(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close(info.ID) })
	real, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	return s, info.ID, real, func() bool { _, err := os.Stat(filepath.Join(real, "launched")); return err == nil }
}

func TestPreviewStartsOnlyWhenTrusted(t *testing.T) {
	s, ws, _, launched := previewProject(t)
	const file = "src/My Button.tsx"
	if _, err := s.PreviewStart(ws, file); err == nil || !strings.Contains(err.Error(), "not trusted") {
		t.Fatalf("got %v", err)
	}
	if launched() || len(s.servers) != 0 {
		t.Fatal("an untrusted project started a process")
	}
	if err := s.PreviewTrust(ws, file); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.PreviewTrusted(ws, file); !ok || err != nil {
		t.Fatalf("trust not remembered: %v %v", ok, err)
	}
	url, err := s.PreviewStart(ws, file)
	if err != nil || url != "http://127.0.0.1:1/__ayaz_preview?file=src%2FMy+Button.tsx" || !launched() {
		t.Fatalf("url %q, err %v", url, err)
	}
}

func TestPreviewEndsWithItsWorkspace(t *testing.T) {
	s, ws, root, _ := previewProject(t)
	if err := s.PreviewTrust(ws, "src/My Button.tsx"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PreviewStart(ws, "src/My Button.tsx"); err != nil {
		t.Fatal(err)
	}
	srv, started, err := s.previews.Open(ws, root, t.TempDir())
	if err != nil || started {
		t.Fatalf("no running server: %v", err)
	}
	s.Close(ws)
	select {
	case <-srv.Done():
	case <-time.After(10 * time.Second):
		t.Fatal("server still runs after its workspace closed")
	}
}

func TestPreviewRefuses(t *testing.T) {
	s, ws, root, launched := previewProject(t)
	outside := filepath.Join(t.TempDir(), "Outside.tsx")
	if err := os.WriteFile(outside, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "src/Link.tsx")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"src/Link.tsx", "../Outside.tsx", outside, "main.go", "src/Missing.tsx"} {
		if err := s.PreviewTrust(ws, path); err == nil {
			t.Errorf("trust accepted %s", path)
		}
		if _, err := s.PreviewStart(ws, path); err == nil {
			t.Errorf("start accepted %s", path)
		}
	}
	if launched() {
		t.Error("a refused path started a process")
	}
}

func TestPreviewNotInServerBuild(t *testing.T) {
	s, ws, _, _ := previewProject(t)
	was := serverBuild
	serverBuild = true
	t.Cleanup(func() { serverBuild = was })
	if err := s.PreviewTrust(ws, "src/My Button.tsx"); err == nil {
		t.Fatal("the server build accepted a preview")
	}
}

func TestPreviewCloseWhileStarting(t *testing.T) {
	s, ws, root, launched := previewProject(t)
	node := filepath.Join(t.TempDir(), "node")
	// never READY
	if err := os.WriteFile(node, []byte("#!/bin/sh\ntouch \"$2/launched\"\ncat >/dev/null\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	s.previews.Node = func() (string, error) { return node, nil }
	if err := s.PreviewTrust(ws, "src/My Button.tsx"); err != nil {
		t.Fatal(err)
	}
	failed := make(chan error, 1)
	go func() {
		_, err := s.PreviewStart(ws, "src/My Button.tsx")
		failed <- err
	}()
	for deadline := time.Now().Add(10 * time.Second); !launched(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("never started")
		}
	}
	srv, started, err := s.previews.Open(ws, root, t.TempDir())
	if err != nil || started {
		t.Fatalf("no starting server: %v", err)
	}
	s.Close(ws)
	select {
	case err := <-failed:
		if err == nil {
			t.Fatal("a closed workspace got a preview")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("still waiting after the workspace closed")
	}
	select {
	case <-srv.Done():
	case <-time.After(10 * time.Second):
		t.Fatal("server still runs")
	}
}

func TestPreviewTrustIsPerViteProject(t *testing.T) {
	s, ws, root, launched := previewProject(t)
	for _, name := range []string{"sub/vite.config.js", "sub/src/Card.vue"} {
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.PreviewTrust(ws, "src/My Button.tsx"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PreviewStart(ws, "sub/src/Card.vue"); err == nil || launched() {
		t.Fatal("trust for the outer project ran the inner one")
	}
	if err := s.PreviewTrust(ws, "sub/src/Card.vue"); err != nil {
		t.Fatal(err)
	}
	// relative to the Vite project, not the workspace
	if url, err := s.PreviewStart(ws, "sub/src/Card.vue"); err != nil || !strings.HasSuffix(url, "?file=src%2FCard.vue") {
		t.Fatalf("url %q, err %v", url, err)
	}
}

package app

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/Mirac61/ayaz/internal/workspace"
)

// The panel reloads on git:changed, also after a failed call: a conflicting pop has changed files.
func TestGitStashEmitsAfterSuccessAndFailure(t *testing.T) {
	root := t.TempDir()
	for _, args := range [][]string{
		{"init", "-q"},
		{"config", "user.name", "t"},
		{"config", "user.email", "t@t"},
		{"commit", "-q", "--allow-empty", "-m", "base"},
	} {
		if out, err := exec.Command("git", append([]string{"-C", root}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	s := NewWorkspaceService(nil)
	var events []string
	s.emitted = func(name string, _ any) { events = append(events, name) }
	w, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(root, "x"), []byte("1"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := s.GitStashPush(w.ID, "n"); err != nil {
		t.Fatal(err)
	}
	list, err := s.GitStashes(w.ID)
	if err != nil || len(list) != 1 {
		t.Fatalf("GitStashes = %+v, %v", list, err)
	}
	if err := s.GitStashDrop(w.ID, "gone"); err == nil {
		t.Fatal("an unknown hash must fail")
	}
	if len(events) != 2 || events[0] != "git:changed" || events[1] != "git:changed" {
		t.Fatalf("events = %v", events)
	}

	if _, err := s.GitStashes("nope"); !errors.Is(err, workspace.ErrUnknown) {
		t.Fatalf("GitStashes = %v", err)
	}
	if err := s.GitStashPop("nope", list[0].Hash); !errors.Is(err, workspace.ErrUnknown) || len(events) != 2 {
		t.Fatalf("GitStashPop = %v, events %v", err, events)
	}
}

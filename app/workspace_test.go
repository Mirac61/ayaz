package app

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/Mirac61/ayaz/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Every workspace method answers an unknown workspace ID with ErrUnknown instead of a panic or a zero value.
func TestUnknownWorkspaceIsAnError(t *testing.T) {
	s := NewWorkspaceService(nil)
	ws := "nope"
	calls := map[string]func() error{
		"GitBranch":         func() error { _, err := s.GitBranch(ws); return err },
		"GitStatus":         func() error { _, err := s.GitStatus(ws); return err },
		"GitDetailedStatus": func() error { _, err := s.GitDetailedStatus(ws); return err },
		"GitStageFile":      func() error { return s.GitStageFile(ws, "a") },
		"GitUnstageFile":    func() error { return s.GitUnstageFile(ws, "a") },
		"GitDiscardFile":    func() error { return s.GitDiscardFile(ws, "a") },
		"GitStageAll":       func() error { return s.GitStageAll(ws) },
		"GitUnstageAll":     func() error { return s.GitUnstageAll(ws) },
		"GitCommit":         func() error { return s.GitCommit(ws, "m") },
		"GitPush":           func() error { return s.GitPush(ws) },
		"GitUpstream":       func() error { _, err := s.GitUpstream(ws); return err },
		"GitPull":           func() error { return s.GitPull(ws) },
		"GitFetch":          func() error { return s.GitFetch(ws) },
		"GitRebase":         func() error { return s.GitRebase(ws) },
		"GitHead":           func() error { _, err := s.GitHead(ws, "a"); return err },
		"GitFileLog":        func() error { _, err := s.GitFileLog(ws, "a", 0); return err },
		"GitLineLog":        func() error { _, err := s.GitLineLog(ws, "a", 1, 1, 0); return err },
		"GitCommitURL":      func() error { _, err := s.GitCommitURL(ws, "abcd"); return err },
		"GitLog":            func() error { _, err := s.GitLog(ws, false, 0); return err },
		"GitCommitFiles":    func() error { _, err := s.GitCommitFiles(ws, "abcd"); return err },
		"GitFileAt":         func() error { _, err := s.GitFileAt(ws, "a", "abcd"); return err },
		"GitIndex":          func() error { _, err := s.GitIndex(ws, "a"); return err },
		"GitStage":          func() error { _, err := s.GitStage(ws, "a", 2); return err },
		"GitApplyHunk":      func() error { return s.GitApplyHunk(ws, "a", "", false) },
		"GitSnapshot":       func() error { _, err := s.GitSnapshot(ws); return err },
		"GitChangedSince":   func() error { _, err := s.GitChangedSince(ws, "abcd"); return err },
		"GitRestoreFile":    func() error { return s.GitRestoreFile(ws, "abcd", "a") },
		"GitBlame":          func() error { _, err := s.GitBlame(ws, "a", "", 1); return err },
		"List":              func() error { _, err := s.List(ws, ""); return err },
		"ReadText":          func() error { _, err := s.ReadText(ws, "a"); return err },
		"Preview":           func() error { _, err := s.Preview(ws, "a", 10); return err },
		"WriteText":         func() error { _, err := s.WriteText(ws, "a", "", 0); return err },
		"Create":            func() error { return s.Create(ws, "a", false) },
		"WriteNew":          func() error { return s.WriteNew(ws, "a", nil) },
		"Rename":            func() error { return s.Rename(ws, "a", "b") },
		"Trash":             func() error { return s.Trash(ws, "a") },
		"Reveal":            func() error { return s.Reveal(ws, "a") },
		"Find":              func() error { _, err := s.Find(ws, "a", 1, false); return err },
		"History":           func() error { _, err := s.History(ws, "a"); return err },
		"HistoryText":       func() error { _, err := s.HistoryText(ws, "a", 0); return err },
		"SwapWrite":         func() error { return s.SwapWrite(ws, "a", "") },
		"SwapRemove":        func() error { return s.SwapRemove(ws, "a") },
		"Swaps":             func() error { _, err := s.Swaps(ws); return err },
	}
	for name, call := range calls {
		if err := call(); !errors.Is(err, workspace.ErrUnknown) {
			t.Errorf("%s(%q) = %v, want ErrUnknown", name, ws, err)
		}
	}
}

type titleWindow struct {
	application.Window
	title string
}

func (w *titleWindow) SetTitle(title string) application.Window {
	w.title = title
	return w
}

func TestSetTitle(t *testing.T) {
	s := NewWorkspaceService(nil)
	// no window (server build): nothing happens
	s.SetTitle(context.Background(), "x")
	w := &titleWindow{}
	s.SetTitle(context.WithValue(context.Background(), application.WindowKey, application.Window(w)), "a\x00b")
	if w.title != "ab" {
		t.Errorf("title = %q, want %q", w.title, "ab")
	}
}

func TestSanitizeWindowTitle(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"main.go — ayaz", "main.go — ayaz"},
		{"", "Ayaz"},
		{"  \n\r\t\x00  ", "Ayaz"},
		{"evil\u202ego.niam\x00\n — ayaz", "evilgo.niam — ayaz"},
		{strings.Repeat("ä", 300), strings.Repeat("ä", maxWindowTitleRunes)},
	}
	for _, tc := range cases {
		got := sanitizeWindowTitle(tc.in)
		if got != tc.want {
			t.Errorf("sanitizeWindowTitle(%q) = %q (len %d runes), want %q", tc.in, got, utf8.RuneCountInString(got), tc.want)
		}
	}
}

func TestGitFileAtInDeletedFolder(t *testing.T) {
	root := t.TempDir()
	run := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", root}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	run("init", "-q")
	run("config", "user.name", "t")
	run("config", "user.email", "t@t")
	if err := os.MkdirAll(filepath.Join(root, "old", "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "old", "sub", "gone.txt"), []byte("before\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run("add", ".")
	run("commit", "-q", "-m", "add")
	first := run("rev-parse", "HEAD")

	run("rm", "-qr", "old")
	if err := os.WriteFile(filepath.Join(root, "keep.txt"), []byte("k\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run("add", ".")
	run("commit", "-q", "-m", "remove folder")

	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}

	s := NewWorkspaceService(nil)
	w, err := s.reg.Open(root)
	if err != nil {
		t.Fatal(err)
	}

	got, err := s.GitFileAt(w.ID, "old/sub/gone.txt", first)
	if err != nil || !got.Tracked || got.Text != "before\n" {
		t.Fatalf("GitFileAt deleted folder = %+v, %v; want Tracked with text", got, err)
	}
	if got, err := s.GitIndex(w.ID, "old/sub/gone.txt"); err != nil || got.Tracked {
		t.Fatalf("GitIndex deleted folder = %+v, %v; want untracked, no error", got, err)
	}
	if got, err := s.GitStage(w.ID, "old/sub/gone.txt", 2); err != nil || got.Tracked {
		t.Fatalf("GitStage deleted folder = %+v, %v; want untracked, no error", got, err)
	}
	// the folder is now a regular file
	if err := os.WriteFile(filepath.Join(root, "old"), []byte("file\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got, err = s.GitFileAt(w.ID, "old/sub/gone.txt", first); err != nil || got.Text != "before\n" {
		t.Fatalf("GitFileAt folder replaced by file = %+v, %v", got, err)
	}
	for _, bad := range []string{"../secret", "escape/missing/secret"} {
		if _, err := s.GitFileAt(w.ID, bad, first); !errors.Is(err, workspace.ErrOutside) {
			t.Errorf("GitFileAt(%q) = %v, want ErrOutside", bad, err)
		}
	}
}

package git

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStashRoundTrip(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "x", "1", "base")
	if err := StashPush(root, ""); err == nil {
		t.Fatal("a clean tree must say there is nothing to stash")
	}
	write(t, filepath.Join(root, "x"), "2")
	write(t, filepath.Join(root, "new"), "n")
	if err := StashPush(root, "first"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "new")); err == nil {
		t.Fatal("the new file stayed behind")
	}
	list, err := Stashes(root)
	if err != nil || len(list) != 1 || list[0].Message != "On main: first" || list[0].Time <= 0 {
		t.Fatalf("Stashes = %+v, %v", list, err)
	}
	first := list[0].Hash

	// a newer stash moves "first" to stash@{1}; the hash must still find it
	write(t, filepath.Join(root, "x"), "3")
	if err := StashPush(root, "second"); err != nil {
		t.Fatal(err)
	}
	if err := StashDrop(root, first); err != nil {
		t.Fatal(err)
	}
	list, _ = Stashes(root)
	if len(list) != 1 || list[0].Message != "On main: second" {
		t.Fatalf("dropped the wrong one: %+v", list)
	}
	if err := StashDrop(root, first); err == nil {
		t.Fatal("dropping a gone stash must fail")
	}

	if err := StashApply(root, list[0].Hash); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(root, "x")); string(b) != "3" {
		t.Fatalf("x = %q after apply", b)
	}
	gitIn(t, root, "checkout", "-q", "--", "x")
	if err := StashPop(root, list[0].Hash); err != nil {
		t.Fatal(err)
	}
	if list, _ = Stashes(root); len(list) != 0 {
		t.Fatalf("pop kept %+v", list)
	}
}

// A stash pushed in a terminal between the lookup and the drop moves the numbers: the wrong one goes back.
func TestStashDropPutsBackTheWrongOne(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "x", "1", "base")
	for _, m := range []string{"mine", "newer"} {
		write(t, filepath.Join(root, "x"), m)
		if err := StashPush(root, m); err != nil {
			t.Fatal(err)
		}
	}
	list, _ := Stashes(root)
	mine := list[1].Hash

	// 0 was right when we looked; by now it names "newer"
	if dropped, err := dropAt(root, 0, mine); err != nil || dropped {
		t.Fatalf("dropAt = %v, %v", dropped, err)
	}
	after, _ := Stashes(root)
	if len(after) != 2 || after[0] != list[0] || after[1] != list[1] {
		t.Fatalf("list = %+v, want %+v", after, list)
	}
	if err := StashDrop(root, mine); err != nil {
		t.Fatal(err)
	}
	if after, _ = Stashes(root); len(after) != 1 || after[0].Message != "On main: newer" {
		t.Fatalf("list = %+v", after)
	}
}

func TestStashPopWithConflictKeepsTheEntry(t *testing.T) {
	root := repo(t)
	commitFile(t, root, "x", "1", "base")
	write(t, filepath.Join(root, "x"), "stashed")
	if err := StashPush(root, "s"); err != nil {
		t.Fatal(err)
	}
	commitFile(t, root, "x", "other", "other")
	list, _ := Stashes(root)
	if err := StashPop(root, list[0].Hash); err == nil {
		t.Fatal("a conflict must be an error")
	}
	if after, _ := Stashes(root); len(after) != 1 {
		t.Fatalf("list = %+v", after)
	}
}

// A linked worktree keeps HEAD to itself but shares the stashes with the main one.
func TestWatchSeesStashDropInLinkedWorktree(t *testing.T) {
	main := repo(t)
	commitFile(t, main, "x", "1", "base")
	for _, m := range []string{"a", "b"} {
		write(t, filepath.Join(main, "x"), m)
		if err := StashPush(main, m); err != nil {
			t.Fatal(err)
		}
	}
	linked := filepath.Join(t.TempDir(), "linked")
	gitIn(t, main, "worktree", "add", "-q", "--detach", linked)
	hit := make(chan struct{}, 1)
	go Watch(t.Context(), linked, func() {
		select {
		case hit <- struct{}{}:
		default:
		}
	})
	time.Sleep(100 * time.Millisecond)
	gitIn(t, main, "stash", "drop", "-q", "stash@{1}")
	select {
	case <-hit:
	case <-time.After(3 * Poll):
		t.Fatal("stash drop not seen")
	}
}

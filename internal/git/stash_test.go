package git

import (
	"os"
	"path/filepath"
	"testing"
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

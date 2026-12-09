package git

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// StashEntry is one entry of `git stash list`, newest first.
type StashEntry struct {
	Hash    string `json:"hash"`
	Message string `json:"message"`
	Time    int64  `json:"time"`
}

// Stashes lists the stashes; outside a repository or without any it returns an empty slice and no error.
func Stashes(root string) ([]StashEntry, error) {
	out, ok, err := run(root, "stash", "list", "-z", "--encoding=UTF-8", "--format=%H%x00%at%x00%gs")
	list := []StashEntry{}
	if err != nil || !ok {
		return list, err
	}
	for f := strings.Split(string(out), "\x00"); len(f) >= 3; f = f[3:] {
		t, _ := strconv.ParseInt(f[1], 10, 64)
		list = append(list, StashEntry{Hash: f[0], Time: t, Message: f[2]})
	}
	return list, nil
}

// StashPush puts all changes, new files included, into a new stash; msg may be empty.
func StashPush(root, msg string) error {
	args := []string{"stash", "push", "--include-untracked"}
	if m := strings.TrimSpace(msg); m != "" {
		args = append(args, "-m", m)
	}
	before, err := Stashes(root)
	if err != nil {
		return err
	}
	if err := stashRun(root, args...); err != nil {
		return err
	}
	// git exits 0 when there is nothing to save
	after, err := Stashes(root)
	if err == nil && len(after) == len(before) {
		return errors.New("nothing to stash")
	}
	return err
}

// StashPop brings the stash back and removes it. On a conflict the entry stays.
func StashPop(root, hash string) error {
	if err := StashApply(root, hash); err != nil {
		return err
	}
	if err := StashDrop(root, hash); err != nil {
		return fmt.Errorf("the changes are back, but the stash is still in the list: %w", err)
	}
	return nil
}

// StashApply brings the stash back and keeps it. git takes the hash here, so no number can move under it.
func StashApply(root, hash string) error {
	if _, err := stashIndex(root, hash); err != nil {
		return err
	}
	return stashRun(root, "stash", "apply", hash)
}

// StashDrop deletes the stash.
func StashDrop(root, hash string) error {
	for range 3 {
		i, err := stashIndex(root, hash)
		if err != nil {
			return err
		}
		if dropped, err := dropAt(root, i, hash); err != nil || dropped {
			return err
		}
	}
	return errors.New("the stash list keeps changing, nothing was deleted")
}

// stashIndex is the n of stash@{n} for the hash right now.
func stashIndex(root, hash string) (int, error) {
	list, err := Stashes(root)
	if err != nil {
		return 0, err
	}
	i := slices.IndexFunc(list, func(s StashEntry) bool { return s.Hash == hash })
	if i < 0 {
		return 0, errors.New("that stash no longer exists")
	}
	return i, nil
}

var droppedHash = regexp.MustCompile(`\(([0-9a-f]{40,64})\)`)

// dropAt drops stash@{i}. git only drops by number, and a stash pushed meanwhile moves the numbers: git names
// the commit it dropped, and one that is not hash is stored again (false, nil: look the number up once more).
func dropAt(root string, i int, hash string) (bool, error) {
	out, ok, err := run(root, "stash", "drop", fmt.Sprintf("stash@{%d}", i))
	if err != nil {
		return false, err
	}
	if !ok {
		return false, fmt.Errorf("git stash drop failed: %s", strings.TrimSpace(string(out)))
	}
	m := droppedHash.FindSubmatch(out)
	if m == nil || string(m[1]) == hash {
		return true, nil
	}
	wrong := string(m[1])
	subject, ok, err := run(root, "log", "-1", "--encoding=UTF-8", "--format=%s", wrong)
	if err == nil && ok {
		err = stashRun(root, "stash", "store", "-m", strings.TrimSpace(string(subject)), wrong)
	}
	if err != nil || !ok {
		return false, fmt.Errorf("another stash was dropped by mistake, bring it back with: git stash store %s", wrong)
	}
	return false, nil
}

func stashRun(root string, args ...string) error {
	out, ok, err := run(root, args...)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("git stash %s failed: %s", args[1], strings.TrimSpace(string(out)))
	}
	return nil
}

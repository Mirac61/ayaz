package git

import (
	"errors"
	"fmt"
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

// StashPop brings the stash back and removes it. On a conflict git keeps the entry.
func StashPop(root, hash string) error { return stashOn(root, "pop", hash) }

// StashApply brings the stash back and keeps it.
func StashApply(root, hash string) error { return stashOn(root, "apply", hash) }

// StashDrop deletes the stash.
func StashDrop(root, hash string) error { return stashOn(root, "drop", hash) }

// stashOn finds the entry by its hash: the number in stash@{n} moves when a stash is added in a terminal,
// and the wrong one must never be dropped.
func stashOn(root, op, hash string) error {
	list, err := Stashes(root)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(list, func(s StashEntry) bool { return s.Hash == hash })
	if i < 0 {
		return errors.New("that stash no longer exists")
	}
	return stashRun(root, "stash", op, fmt.Sprintf("stash@{%d}", i))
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

package app

import (
	"errors"
	"io/fs"
	"path"
	"path/filepath"
	"syscall"

	"github.com/Mirac61/ayaz/internal/git"
	"github.com/Mirac61/ayaz/internal/workspace"
)

// FolderSummary is branch, upstream distance and changed paths of a folder that is not open, for the start page.
func (s *WorkspaceService) FolderSummary(root string) (git.Summary, error) {
	return git.Summarize(root)
}

// GitBranch is the folder's branch, a short SHA when detached, "" outside a repository.
func (s *WorkspaceService) GitBranch(ws string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.Branch(w.Root)
}

// GitStatus is each changed, untracked or ignored path's state for the tree (see git.Status).
func (s *WorkspaceService) GitStatus(ws string) (map[string]string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Status(w.Root)
}

// GitDetailedStatus returns detailed info for each changed file.
func (s *WorkspaceService) GitDetailedStatus(ws string) ([]git.FileStatus, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.StatusDetailed(w.Root)
}

// GitStageFile stages a single file in the index.
func (s *WorkspaceService) GitStageFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.StageFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUnstageFile unstages a single file from the index.
func (s *WorkspaceService) GitUnstageFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.UnstageFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitSnapshot is a tree object of the working tree as it is now, "" outside a repository (see git.Snapshot).
func (s *WorkspaceService) GitSnapshot(ws string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.Snapshot(w.Root)
}

// GitChangedSince lists the files that differ from an earlier GitSnapshot.
func (s *WorkspaceService) GitChangedSince(ws, snap string) ([]git.Change, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.ChangedSince(w.Root, snap)
}

// GitRestoreFile puts a file back as it was in an earlier GitSnapshot.
func (s *WorkspaceService) GitRestoreFile(ws, snap, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.RestoreFile(w.Root, snap, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitDiscardFile discards changes to a file (reverts to HEAD or removes if untracked).
func (s *WorkspaceService) GitDiscardFile(ws, path string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	if err := git.DiscardFile(w.Root, path); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitStageAll stages all changes in the repository.
func (s *WorkspaceService) GitStageAll(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.StageAll(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUnstageAll unstages all staged changes in the repository.
func (s *WorkspaceService) GitUnstageAll(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.UnstageAll(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitCommit creates a new git commit with message from staged changes.
func (s *WorkspaceService) GitCommit(ws, msg string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Commit(w.Root, msg); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitUpstream reports the branch and its distance to the remote tracking branch (how many commits to push and to pull).
func (s *WorkspaceService) GitUpstream(ws string) (git.Summary, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return git.Summary{}, err
	}
	return git.Upstream(w.Root)
}

// GitPush pushes committed changes to the remote.
func (s *WorkspaceService) GitPush(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Push(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitBrowseURL is the web address of a file line on origin (the current branch, or the commit with permalink).
func (s *WorkspaceService) GitBrowseURL(ws, path string, line int, permalink bool) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.BrowseURL(w.Root, path, line, permalink)
}

// GitPull pulls changes from the remote.
func (s *WorkspaceService) GitPull(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Pull(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitFetch fetches remote refs.
func (s *WorkspaceService) GitFetch(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Fetch(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitBranches lists the local branches, the most recently committed first.
func (s *WorkspaceService) GitBranches(ws string) ([]string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Branches(w.Root)
}

// GitBranchList lists local and remote-only branches with remote and merged status.
func (s *WorkspaceService) GitBranchList(ws string) ([]git.BranchInfo, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.BranchList(w.Root)
}

// GitCheckout switches to a local branch.
func (s *WorkspaceService) GitCheckout(ws, branch string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Checkout(w.Root, branch); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitCreateBranch creates a branch at HEAD and switches to it.
func (s *WorkspaceService) GitCreateBranch(ws, name string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.CreateBranch(w.Root, name); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitDeleteBranch safely deletes a merged local branch.
func (s *WorkspaceService) GitDeleteBranch(ws, name string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.DeleteBranch(w.Root, name); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// GitRebase rebases the current branch on its upstream branch.
func (s *WorkspaceService) GitRebase(ws string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if err := git.Rebase(w.Root); err != nil {
		return err
	}
	s.emit("git:changed", GitChange{WS: ws})
	return nil
}

// HeadFile is a file's text at HEAD; Tracked is false for new files and outside a repository.
type HeadFile struct {
	Text    string `json:"text"`
	Tracked bool   `json:"tracked"`
}

func (s *WorkspaceService) GitHead(ws, path string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if _, err := w.Resolve(path); err != nil {
		return HeadFile{}, err
	}
	text, tracked, err := git.Head(w.Root, path)
	return HeadFile{Text: text, Tracked: tracked}, err
}

// GitLog is the newest commits for the History section: HEAD and its upstream, or with all every branch.
func (s *WorkspaceService) GitLog(ws string, all bool, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Log(w.Root, all, limit)
}

// GitFileLog is the newest commits that touched path, following renames.
func (s *WorkspaceService) GitFileLog(ws, rel string, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return nil, err
	}
	return git.FileLog(w.Root, rel, limit)
}

// GitLineLog is the newest commits that changed the lines from..to of path.
func (s *WorkspaceService) GitLineLog(ws, rel string, from, to, limit int) ([]git.LogCommit, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return nil, err
	}
	return git.LineLog(w.Root, rel, from, to, limit)
}

// GitCommitURL is the web address of a commit on origin.
func (s *WorkspaceService) GitCommitURL(ws, rev string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	return git.CommitURL(w.Root, rev)
}

// GitStashes lists the stashes, newest first.
func (s *WorkspaceService) GitStashes(ws string) ([]git.StashEntry, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Stashes(w.Root)
}

// GitStashPush puts all changes, new files included, into a new stash.
func (s *WorkspaceService) GitStashPush(ws, msg string) error {
	return s.gitStash(ws, msg, git.StashPush)
}

// GitStashPop brings a stash back and removes it.
func (s *WorkspaceService) GitStashPop(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashPop)
}

// GitStashApply brings a stash back and keeps it.
func (s *WorkspaceService) GitStashApply(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashApply)
}

// GitStashDrop deletes a stash.
func (s *WorkspaceService) GitStashDrop(ws, hash string) error {
	return s.gitStash(ws, hash, git.StashDrop)
}

func (s *WorkspaceService) gitStash(ws, arg string, op func(root, arg string) error) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	// also after an error: a pop with a conflict has changed files
	defer s.emit("git:changed", GitChange{WS: ws})
	return op(w.Root, arg)
}

// GitCommitFiles is the files a commit touched (rev: a hash, optionally with ^ or ~N).
func (s *WorkspaceService) GitCommitFiles(ws, rev string) ([]git.CommitFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	return git.Files(w.Root, rev)
}

// resolveGitPath checks rel with w.Resolve, walking up folders that are gone from the working tree or are now files.
func resolveGitPath(w *workspace.Workspace, rel string) error {
	for cur := rel; ; cur = path.Dir(filepath.ToSlash(cur)) {
		_, err := w.Resolve(cur)
		if !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, syscall.ENOTDIR) || cur == "." || cur == "/" {
			return err
		}
	}
}

// GitFileAt is a file's text at a commit; Tracked is false when the file did not exist there.
func (s *WorkspaceService) GitFileAt(ws, rel, rev string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, rel); err != nil {
		return HeadFile{}, err
	}
	text, ok, err := git.FileAt(w.Root, rel, rev)
	return HeadFile{Text: text, Tracked: ok}, err
}

// GitIndex is a file's text in the index (staged); Tracked is false when it isn't in the index.
func (s *WorkspaceService) GitIndex(ws, path string) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, path); err != nil {
		return HeadFile{}, err
	}
	text, tracked, err := git.Index(w.Root, path)
	return HeadFile{Text: text, Tracked: tracked}, err
}

// GitStage is a file's text in merge stage n (1 base, 2 ours, 3 theirs); Tracked is false when that stage is missing.
func (s *WorkspaceService) GitStage(ws, path string, n int) (HeadFile, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return HeadFile{}, err
	}
	if err := resolveGitPath(w, path); err != nil {
		return HeadFile{}, err
	}
	text, ok, err := git.Stage(w.Root, path, n)
	return HeadFile{Text: text, Tracked: ok}, err
}

// GitApplyHunk stages one hunk of a file in the index, or with reverse takes it out again (see git.ApplyHunk).
func (s *WorkspaceService) GitApplyHunk(ws, path, hunk string, reverse bool) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	if _, err := w.Resolve(path); err != nil {
		return err
	}
	return git.ApplyHunk(w.Root, path, hunk, reverse)
}

// GitBlame is who last changed line (1-based) of a file; text is the buffer's if it has unsaved changes, else "".
// nil: nothing to show (no repository, file not tracked).
func (s *WorkspaceService) GitBlame(ws, path, text string, line int) (*git.Blame, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return nil, err
	}
	if _, err := w.Resolve(path); err != nil {
		return nil, err
	}
	b, ok, err := git.LineBlame(w.Root, path, text, line)
	if !ok || err != nil {
		return nil, err
	}
	return &b, nil
}

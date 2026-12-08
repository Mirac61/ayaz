import React, { useEffect, useRef, useState } from "react";
import type { FileStatus, LogCommit } from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import { ContextMenu, type MenuItem } from "../ui/ui";
import { GitHistory } from "./GitHistory";
import { Glyph } from "./Tree";

export interface GitItem {
  path: string;
  status: string; // "M" | "A" | "D" | "?" | "U" | "R"
  isStaged: boolean;
  key: string;
  added: number; // lines added on this side (index or working tree)
  removed: number; // lines removed on this side
}

interface Props {
  status: Record<string, string>;
  detailedFiles?: FileStatus[];
  branch: string;
  onOpen(path: string): void;
  onDiff(path: string): void;
  onDiffSplit?(path: string): void;
  onLeave(): void;
  onLazygit(): void;
  onStageFile?(path: string): Promise<void>;
  onUnstageFile?(path: string): Promise<void>;
  onDiscardFile?(path: string): Promise<void>;
  onStageAll?(): Promise<void>;
  onUnstageAll?(): Promise<void>;
  onCommit?(msg: string): Promise<void>;
  onPush?(): Promise<void> | void;
  onPull?(): Promise<void> | void;
  onFetch?(): Promise<void> | void;
  onBranch?(): void; // the branch picker: lists the branches and offers a new one
  onRebase?(): Promise<void> | void;
  // the History section: `git log`, and a counter that changes on every `git:changed`
  loadLog?(all: boolean): Promise<LogCommit[]>;
  gitRev?: number;
}

const HISTORY_KEY = "ayaz.gitHistory";

const readHistoryOpen = (): boolean => {
  try {
    return localStorage.getItem(HISTORY_KEY) !== "closed";
  } catch {
    return true;
  }
};

// Keys that act on a change; on a commit row they do nothing.
const CHANGE_KEYS = ["s", "+", "a", "-", "u", "x", "X"];

const GIT_BADGE: Record<string, string> = {
  M: "M",
  A: "A",
  D: "D",
  "?": "U",
  U: "!",
  R: "R",
};

const GIT_CLASS: Record<string, string> = {
  M: "git-mod",
  A: "git-add",
  D: "git-del",
  "?": "git-add",
  U: "git-conflict",
  R: "git-mod",
};

export const GitChanges: React.FC<Props> = ({
  status,
  detailedFiles,
  branch,
  onOpen,
  onDiff,
  onDiffSplit,
  onLeave,
  onLazygit,
  onStageFile,
  onUnstageFile,
  onDiscardFile,
  onStageAll,
  onUnstageAll,
  onCommit,
  onPush,
  onPull,
  onFetch,
  onBranch,
  onRebase,
  loadLog,
  gitRev = 0,
}) => {
  const el = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [busyRemote, setBusyRemote] = useState<string | null>(null);
  const commitInputRef = useRef<HTMLTextAreaElement>(null);
  const [histOpen, setHistOpen] = useState(readHistoryOpen);
  const [histAll, setHistAll] = useState(false);
  const [commits, setCommits] = useState<LogCommit[]>([]);
  const [histFailed, setHistFailed] = useState(false);
  const [histTry, setHistTry] = useState(0);

  // Group items into Staged and Unstaged
  let stagedItems: GitItem[] = [];
  let unstagedItems: GitItem[] = [];

  if (detailedFiles && detailedFiles.length > 0) {
    const sorted = [...detailedFiles].sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
    for (const f of sorted) {
      if (f.staged) {
        stagedItems.push({
          path: f.path,
          status: f.status,
          isStaged: true,
          key: `s:${f.path}`,
          added: f.stagedAdditions ?? 0,
          removed: f.stagedDeletions ?? 0,
        });
      }
      if (f.unstaged) {
        unstagedItems.push({
          path: f.path,
          status: f.status,
          isStaged: false,
          key: `u:${f.path}`,
          added: f.unstagedAdditions ?? 0,
          removed: f.unstagedDeletions ?? 0,
        });
      }
    }
  } else {
    // Fallback: simple status map
    unstagedItems = Object.entries(status)
      .filter(([_, code]) => code !== "!")
      .sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
      .map(([path, code]) => ({
        path,
        status: code,
        isStaged: false,
        key: `u:${path}`,
        added: 0,
        removed: 0,
      }));
  }

  const allItems: GitItem[] = [...stagedItems, ...unstagedItems];
  // The cursor runs over the changes, then on into the history rows.
  const histRows = histOpen ? commits : [];
  const total = allItems.length + histRows.length;
  const cur = Math.max(0, Math.min(cursor, total - 1));
  const inHist = histRows.length > 0 && cur >= allItems.length;
  const showHist = !!loadLog && !!branch && (!histOpen || histFailed || commits.length > 0);
  const stagedAdded = stagedItems.reduce((n, item) => n + item.added, 0);
  const stagedRemoved = stagedItems.reduce((n, item) => n + item.removed, 0);

  useEffect(() => {
    el.current?.focus();
  }, []);

  // Closed: no `git log` runs at all.
  useEffect(() => {
    if (!loadLog || !histOpen || !branch) {
      return;
    }
    let stale = false;
    loadLog(histAll).then(
      (c) => {
        if (!stale) {
          setCommits(c);
          setHistFailed(false);
        }
      },
      () => {
        if (!stale) {
          setCommits([]);
          setHistFailed(true);
        }
      },
    );
    return () => {
      stale = true;
    };
  }, [loadLog, histOpen, histAll, gitRev, branch, histTry]);

  const toggleHistory = () => {
    const next = !histOpen;
    setHistOpen(next);
    try {
      localStorage.setItem(HISTORY_KEY, next ? "open" : "closed");
    } catch {
      // storage unavailable: the state lasts until the panel closes
    }
  };

  const openItem = (path: string) => {
    onOpen(path);
  };

  const diffItem = (path: string) => {
    onDiff(path);
  };

  const diffSplitItem = (path: string) => {
    if (onDiffSplit) {
      onDiffSplit(path);
    } else {
      onDiff(path);
    }
  };

  const handleCommit = async () => {
    const trimmed = commitMsg.trim();
    if (!trimmed || committing || stagedItems.length === 0) {
      return;
    }
    setCommitting(true);
    try {
      await onCommit?.(trimmed);
      setCommitMsg("");
      el.current?.focus();
    } catch {
      // Handled by caller
    } finally {
      setCommitting(false);
    }
  };

  const handleStageToggle = (item: GitItem) => {
    if (item.isStaged) {
      onUnstageFile?.(item.path);
    } else {
      onStageFile?.(item.path);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keys typed into the commit box belong to the box, not to the panel shortcuts (x/y would discard a file).
    // The discard prompt below takes the focus when it opens, so its Enter/Esc still reach this handler.
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
      return;
    }
    if (confirmDiscard) {
      if (e.key === "Enter" || e.key === "y" || e.key === "d") {
        e.preventDefault();
        const p = confirmDiscard;
        setConfirmDiscard(null);
        el.current?.focus();
        void onDiscardFile?.(p);
      } else if (e.key === "Escape" || e.key === "n") {
        e.preventDefault();
        setConfirmDiscard(null);
        el.current?.focus();
      }
      return;
    }

    // Enter on a focused button is that button's click; preventDefault below would cancel it.
    if (e.key === "Enter" && t?.tagName === "BUTTON") {
      return;
    }

    if (inHist && CHANGE_KEYS.includes(e.key)) {
      e.preventDefault();
      return;
    }

    switch (e.key) {
      case "H":
        toggleHistory();
        break;
      case "A":
        if (histOpen) {
          setHistAll((v) => !v);
        }
        break;
      case "j":
      case "ArrowDown":
        setCursor(Math.max(0, Math.min(total - 1, cur + 1)));
        break;
      case "k":
      case "ArrowUp":
        setCursor(Math.max(0, cur - 1));
        break;
      case "g":
        setCursor(0);
        break;
      case "G":
        setCursor(Math.max(0, total - 1));
        break;
      case "Enter":
        if (e.target === e.currentTarget && allItems[cur]) {
          openItem(allItems[cur].path);
        }
        break;
      case "o":
        if (allItems[cur]) {
          openItem(allItems[cur].path);
        }
        break;
      case "c":
        e.preventDefault();
        commitInputRef.current?.focus();
        break;
      case "d":
        if (allItems[cur]) {
          diffItem(allItems[cur].path);
        }
        break;
      case "D":
        if (allItems[cur]) {
          diffSplitItem(allItems[cur].path);
        }
        break;
      case "s":
        if (allItems[cur]) {
          handleStageToggle(allItems[cur]);
        }
        break;
      case "+":
      case "a":
        if (allItems[cur] && !allItems[cur].isStaged) {
          void onStageFile?.(allItems[cur].path);
        } else if (!allItems[cur]) {
          void onStageAll?.();
        }
        break;
      case "-":
      case "u":
        if (allItems[cur] && allItems[cur].isStaged) {
          void onUnstageFile?.(allItems[cur].path);
        } else if (!allItems[cur]) {
          void onUnstageAll?.();
        }
        break;
      case "x":
      case "X":
        if (allItems[cur]) {
          setConfirmDiscard(allItems[cur].path);
        }
        break;
      case "Escape":
        onLeave();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const onContextMenu = (e: React.MouseEvent, item: GitItem, i: number) => {
    e.preventDefault();
    setCursor(i);
    const menuItems: MenuItem[] = [
      item.isStaged
        ? { label: "Unstage file", hint: "u", run: () => void onUnstageFile?.(item.path) }
        : { label: "Stage file", hint: "s", run: () => void onStageFile?.(item.path) },
      { label: "Discard changes...", hint: "x", run: () => setConfirmDiscard(item.path) },
      { label: "Diff split against HEAD", hint: "D", run: () => diffSplitItem(item.path) },
      { label: "Inline diff against HEAD", hint: "d", run: () => diffItem(item.path) },
      { label: "Open file", hint: "Enter", run: () => openItem(item.path) },
      { label: "Open Lazygit", hint: "<Space>gg", run: onLazygit },
    ];
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: menuItems,
    });
  };

  const renderSection = (title: string, items: GitItem[], startIndex: number, isStagedSection: boolean) => {
    if (items.length === 0) {
      return null;
    }

    return (
      <div className="git-changes-section" key={title}>
        <div className="git-section-header">
          <span className="git-section-title">
            {title}
            <span className="git-section-count">{items.length}</span>
          </span>
          <div className="git-section-actions">
            {isStagedSection ? (
              <button
                type="button"
                className="git-action-btn"
                title="Unstage all changes"
                onClick={(e) => {
                  e.stopPropagation();
                  void onUnstageAll?.();
                }}
              >
                Unstage all
              </button>
            ) : (
              <button
                type="button"
                className="git-action-btn"
                title="Stage all changes"
                onClick={(e) => {
                  e.stopPropagation();
                  void onStageAll?.();
                }}
              >
                Stage all
              </button>
            )}
          </div>
        </div>
        {items.map((item, localIdx) => {
          const globalIdx = startIndex + localIdx;
          const isSelected = globalIdx === cur;
          const slash = item.path.lastIndexOf("/");
          const dir = slash >= 0 ? item.path.slice(0, slash + 1) : "";
          const name = slash >= 0 ? item.path.slice(slash + 1) : item.path;
          const badge = GIT_BADGE[item.status] ?? item.status;
          const colorClass = GIT_CLASS[item.status] ?? "git-mod";

          return (
            <div
              key={item.key}
              className={`git-change-row ${isSelected ? "cursor" : ""}`}
              onClick={() => {
                setCursor(globalIdx);
                openItem(item.path);
              }}
              onContextMenu={(e) => onContextMenu(e, item, globalIdx)}
            >
              <span className={`git-status ${colorClass}`}>{badge}</span>
              <div className="git-change-path">
                {dir && <span className="git-change-dir">{dir}</span>}
                <span className="git-change-name">{name}</span>
              </div>
              {(item.added > 0 || item.removed > 0) && (
                <span className="git-row-stats" aria-label={`${item.added} added, ${item.removed} removed`}>
                  {item.added > 0 && <span className="git-add-count">+{item.added}</span>}
                  {item.removed > 0 && <span className="git-del-count">−{item.removed}</span>}
                </span>
              )}
              <div className="git-row-actions">
                {item.isStaged ? (
                  <button
                    type="button"
                    className="git-icon-btn"
                    title="Unstage changes (u)"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onUnstageFile?.(item.path);
                    }}
                  >
                    -
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="git-icon-btn"
                      title="Stage changes (s)"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onStageFile?.(item.path);
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="git-icon-btn"
                      title="Discard changes (x)"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDiscard(item.path);
                      }}
                    >
                      ↺
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={el} className="git-changes" tabIndex={0} role="region" aria-label="Git changes" onKeyDown={onKeyDown}>
      <div className="git-changes-header">
        <button
          type="button"
          className="git-changes-branch"
          aria-label="Switch branch"
          aria-haspopup="dialog"
          title="Switch branch"
          disabled={!branch || !onBranch}
          onClick={() => onBranch?.()}
        >
          <Glyph icon={["\ue725", "inherit"]} />
          <span className="branch-name">{branch || "no repository"}</span>
          <span className="branch-caret" aria-hidden="true">
            ▾
          </span>
        </button>
        <div className="git-remote-toolbar">
          {onPush && (
            <button
              type="button"
              className="git-remote-btn"
              data-glyph={"\ueaa1"}
              aria-label="Push"
              aria-busy={busyRemote === "push"}
              disabled={busyRemote !== null}
              onClick={async () => {
                setBusyRemote("push");
                try {
                  await onPush();
                } finally {
                  setBusyRemote(null);
                }
              }}
              title="Push commits to the remote"
            />
          )}
          {onPull && (
            <button
              type="button"
              className="git-remote-btn"
              data-glyph={"\uea9a"}
              aria-label="Pull"
              aria-busy={busyRemote === "pull"}
              disabled={busyRemote !== null}
              onClick={async () => {
                setBusyRemote("pull");
                try {
                  await onPull();
                } finally {
                  setBusyRemote(null);
                }
              }}
              title="Pull changes from the remote"
            />
          )}
          {onFetch && (
            <button
              type="button"
              className="git-remote-btn"
              data-glyph={"\uea77"}
              aria-label="Fetch"
              aria-busy={busyRemote === "fetch"}
              disabled={busyRemote !== null}
              onClick={async () => {
                setBusyRemote("fetch");
                try {
                  await onFetch();
                } finally {
                  setBusyRemote(null);
                }
              }}
              title="Fetch remote refs"
            />
          )}
        </div>
      </div>

      {confirmDiscard && (
        <div className="git-confirm-discard">
          <div className="git-confirm-text">
            Discard changes to <strong>{confirmDiscard}</strong>?
          </div>
          <div className="git-confirm-sub">This cannot be undone.</div>
          <div className="git-confirm-actions">
            <button
              type="button"
              autoFocus // the prompt takes the focus, so typing in the commit box can never confirm it
              className="git-confirm-btn danger"
              onClick={() => {
                const p = confirmDiscard;
                setConfirmDiscard(null);
                el.current?.focus();
                void onDiscardFile?.(p);
              }}
            >
              Discard (Enter)
            </button>
            <button
              type="button"
              className="git-confirm-btn"
              onClick={() => {
                setConfirmDiscard(null);
                el.current?.focus();
              }}
            >
              Cancel (Esc)
            </button>
          </div>
        </div>
      )}

      {allItems.length === 0 ? (
        <div className={`git-changes-empty${showHist ? " compact" : ""}`}>
          <div className="empty-icon">✓</div>
          <div className="empty-title">Working tree clean</div>
          <div className="empty-sub">No staged or unstaged changes</div>
        </div>
      ) : (
        <div className="git-changes-list">
          {renderSection("Staged", stagedItems, 0, true)}
          {renderSection("Changes", unstagedItems, stagedItems.length, false)}
        </div>
      )}

      {showHist && (
        <GitHistory
          commits={histRows}
          open={histOpen}
          failed={histFailed}
          onRetry={() => setHistTry((n) => n + 1)}
          all={histAll}
          cursor={inHist ? cur - allItems.length : -1}
          alone={allItems.length === 0}
          onToggle={toggleHistory}
          onAll={() => setHistAll((v) => !v)}
          onCursor={(i) => {
            setCursor(allItems.length + i);
            el.current?.focus();
          }}
        />
      )}

      {onCommit && (
        <div className="git-commit-box">
          <textarea
            ref={commitInputRef}
            className="git-commit-input"
            placeholder="Commit message"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleCommit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setConfirmDiscard(null);
                el.current?.focus();
              }
            }}
            rows={2}
          />
          <div className="git-commit-actions">
            <span className="git-commit-meta">
              {stagedItems.length} {stagedItems.length === 1 ? "staged change" : "staged changes"}
              {(stagedAdded > 0 || stagedRemoved > 0) && (
                <>
                  {" · "}
                  <span className="git-add-count">+{stagedAdded}</span> <span className="git-del-count">−{stagedRemoved}</span>
                </>
              )}
            </span>
            <button
              type="button"
              className="git-commit-btn"
              disabled={committing || !commitMsg.trim() || stagedItems.length === 0}
              onClick={() => void handleCommit()}
              title={stagedItems.length === 0 ? "Stage changes first to commit" : "Commit staged changes (Ctrl+Enter)"}
            >
              {committing ? "Committing..." : "Commit"}
            </button>
          </div>
        </div>
      )}

      {menu && <ContextMenu at={{ x: menu.x, y: menu.y }} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
};

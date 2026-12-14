import React, { useEffect, useMemo, useRef, useState } from "react";
import { Ellipsis, Plus } from "lucide-react";
import type { CommitFile, FileStatus, LogCommit, StashEntry } from "../core/backend";
import { ContextMenu, type MenuItem } from "../ui/ui";
import { cursorAfter, GitHistory, type HistRow } from "./GitHistory";
import { GitStash, type StashKeys, type StashOp } from "./GitStash";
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
  ahead?: number; // commits the remote does not have yet
  behind?: number; // commits the remote has and the branch does not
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
  // the History section: `git log`, and a counter that changes on every `git:changed`
  loadLog?(all: boolean): Promise<LogCommit[]>;
  // y and o on a history row
  onCommitAction?(action: "copy" | "open", commit: LogCommit): void;
  gitRev?: number;
  pageRequest?: number; // bumps when the statusline's changed count asks for the Changes page
  onPageRequest?(): void; // the page shows: the caller drops the request, so it never replays
  historyHidden?: boolean;
  graphLines?: boolean;
  onToggleHistory?(): void;
  onToggleGraph?(): void;
  // the Stash page
  loadStashes?(): Promise<StashEntry[]>;
  onStash?(op: StashOp, arg: string): Promise<boolean>;
  // a commit's files (when its row opens), and the diff of one of them
  loadCommitFiles?(hash: string): Promise<CommitFile[]>;
  onOpenRev?(hash: string, file: CommitFile): void;
  onError?(e: unknown): void;
}

const PAGE_KEY = "ayaz.gitPage";
type Page = "changes" | "history" | "stash";
const PAGES: Record<Page, { label: string; title: string }> = {
  changes: { label: "Changes", title: "Changes and commit" },
  history: { label: "History", title: "Commit history (H)" },
  stash: { label: "Stash", title: "Stashes (S)" },
};

const readPage = (): Page => {
  try {
    const saved = localStorage.getItem(PAGE_KEY);
    return saved === "history" || saved === "stash" ? saved : "changes";
  } catch {
    return "changes";
  }
};

// Keys that act on a change; on the history page they do nothing.
const CHANGE_KEYS = ["s", "+", "a", "-", "u", "x", "X", "o", "c", "d", "D", "Enter"];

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
  ahead = 0,
  behind = 0,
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
  loadLog,
  onCommitAction,
  gitRev = 0,
  pageRequest = 0,
  onPageRequest,
  historyHidden = false,
  graphLines = true,
  onToggleHistory,
  onToggleGraph,
  loadStashes,
  onStash,
  loadCommitFiles,
  onOpenRev,
  onError,
}) => {
  const el = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [busyRemote, setBusyRemote] = useState<string | null>(null);
  const commitInputRef = useRef<HTMLTextAreaElement>(null);
  const [page, setPage] = useState(readPage);
  const [histCursor, setHistCursor] = useState(0);
  const stashKeys = useRef<StashKeys>(null);
  // kept here: the stash page unmounts when another page shows
  const [stashNote, setStashNote] = useState("");
  const [histAll, setHistAll] = useState(false);
  // null until the first `git log` is back
  const [commits, setCommits] = useState<LogCommit[] | null>(null);
  const [histFailed, setHistFailed] = useState(false);
  const [histTry, setHistTry] = useState(0);
  // the opened commits (hash → its files); a commit's files never change, so a reload keeps them
  const [opened, setOpened] = useState<Record<string, CommitFile[]>>({});
  // a running load per commit: two activations must share one request
  const loading = useRef(new Map<string, Promise<CommitFile[]>>());

  // Group items into Staged and Unstaged; sorted again only when the files change, not on every cursor move
  const { stagedItems, unstagedItems } = useMemo(() => {
    const stagedItems: GitItem[] = [];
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
    return { stagedItems, unstagedItems };
  }, [detailedFiles, status]);

  const allItems: GitItem[] = [...stagedItems, ...unstagedItems];
  // Changes and history are separate pages, each with its own cursor.
  const hasHistory = !historyHidden && !!loadLog && !!branch;
  const onHistory = hasHistory && page === "history";
  const hasStash = !!loadStashes && !!onStash && !!branch;
  const onStashPage = hasStash && page === "stash";
  const pages: Page[] = ["changes", ...(hasHistory ? ["history" as const] : []), ...(hasStash ? ["stash" as const] : [])];
  // with tabs, the Changes tab carries the count; the headers only tell staged and unstaged apart
  const sectionHeaders = stagedItems.length > 0 || pages.length < 2;
  const shown: Page = onHistory ? "history" : onStashPage ? "stash" : "changes";
  // the commits, and under an opened one its files
  const histRows: HistRow[] = (commits ?? []).flatMap((commit, index): HistRow[] => [
    { kind: "commit", commit, index },
    ...(opened[commit.hash] ?? []).map((file): HistRow => ({ kind: "file", commit, index, file })),
  ]);
  const total = onHistory ? histRows.length : allItems.length;
  const cur = Math.max(0, Math.min(onHistory ? histCursor : cursor, total - 1));
  const moveTo = onHistory ? setHistCursor : setCursor;

  // Rows move when files arrive or the log refreshes: the cursor stays on its row, not on its index.
  const rowsBefore = useRef<HistRow[]>([]);
  useEffect(() => {
    const before = rowsBefore.current;
    rowsBefore.current = histRows;
    if (onHistory) {
      setHistCursor((c) => cursorAfter(before, histRows, c));
    }
  }, [histRows, onHistory]);
  const stagedAdded = stagedItems.reduce((n, item) => n + item.added, 0);
  const stagedRemoved = stagedItems.reduce((n, item) => n + item.removed, 0);

  useEffect(() => {
    el.current?.focus();
  }, []);

  // `git log` runs only while the history page shows.
  useEffect(() => {
    if (!loadLog || !onHistory) {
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
  }, [loadLog, onHistory, histAll, gitRev, branch, histTry]);

  const showPage = (next: Page) => {
    setPage(next);
    setConfirmDiscard(null);
    try {
      localStorage.setItem(PAGE_KEY, next);
    } catch {
      // storage unavailable: the page lasts until the panel closes
    }
  };

  // The statusline's changed count asks for this page, also while History or Stash shows. The request is spent here,
  // so a later reopen keeps the page the user picked in between.
  useEffect(() => {
    if (pageRequest > 0) {
      showPage("changes");
      onPageRequest?.();
    }
  }, [pageRequest]);

  const loadFiles = (hash: string) => {
    const running = loading.current.get(hash);
    if (running) {
      return running;
    }
    const p = loadCommitFiles!(hash).finally(() => loading.current.delete(hash));
    loading.current.set(hash, p);
    return p;
  };

  // Enter or a click on a history row: a commit opens or closes its files, a file opens its diff.
  const activateHist = (row: HistRow) => {
    if (row.kind === "file") {
      onOpenRev?.(row.commit.hash, row.file);
      return;
    }
    const hash = row.commit.hash;
    if (opened[hash]) {
      setOpened(({ [hash]: _, ...rest }) => rest);
    } else if (loadCommitFiles) {
      loadFiles(hash).then(
        (f) => setOpened((o) => ({ ...o, [hash]: f })),
        (e) => onError?.(e),
      );
    }
  };

  const openViewMenu = (x: number, y: number) => {
    // right click on the Changes page: nothing to set up there
    if (!onHistory) {
      return;
    }
    setMenu({
      x,
      y,
      items: [
        { label: graphLines ? "Hide graph lines" : "Show graph lines", run: () => onToggleGraph?.() },
        { label: "Hide history", run: () => onToggleHistory?.() },
      ],
    });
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

    if (onStashPage && stashKeys.current?.onKey(e.key)) {
      e.preventDefault();
      return;
    }

    // y and o act on the commit under the cursor of the history page
    if (onHistory && (e.key === "y" || e.key === "o") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (histRows[cur]) {
        onCommitAction?.(e.key === "y" ? "copy" : "open", histRows[cur].commit);
      }
      return;
    }

    // Enter opens a commit or one of its files on the history page
    if ((onHistory || onStashPage) && CHANGE_KEYS.includes(e.key) && !(onHistory && e.key === "Enter")) {
      e.preventDefault();
      return;
    }

    switch (e.key) {
      case "H":
        if (hasHistory) {
          showPage(onHistory ? "changes" : "history");
          el.current?.focus();
        }
        break;
      case "S":
        if (hasStash) {
          showPage(onStashPage ? "changes" : "stash");
          el.current?.focus();
        }
        break;
      case "A":
        if (onHistory) {
          setHistAll((v) => !v);
        }
        break;
      case "j":
      case "ArrowDown":
        moveTo(Math.max(0, Math.min(total - 1, cur + 1)));
        break;
      case "k":
      case "ArrowUp":
        moveTo(Math.max(0, cur - 1));
        break;
      case "g":
        moveTo(0);
        break;
      case "G":
        moveTo(Math.max(0, total - 1));
        break;
      case "Enter":
        if (e.target !== e.currentTarget) {
          break;
        }
        if (onHistory) {
          if (histRows[cur]) {
            activateHist(histRows[cur]);
          }
        } else if (allItems[cur]) {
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
        {sectionHeaders && (
          <div className="git-section-header">
            <span className="git-section-title">
              {title}
              <span className="git-section-count">{items.length}</span>
            </span>
            <div className="git-section-actions">
              {isStagedSection && (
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
              )}
            </div>
          </div>
        )}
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
                    aria-label={`Unstage changes for ${item.path}`}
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
                      aria-label={`Stage changes for ${item.path}`}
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
                      aria-label={`Discard changes for ${item.path}`}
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
          {shown === "changes" && unstagedItems.length > 0 && onStageAll && (
            <button
              type="button"
              className="git-remote-btn"
              aria-label="Stage all changes"
              title="Stage all changes"
              onClick={() => void onStageAll()}
            >
              <Plus />
            </button>
          )}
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
              title={
                ahead > 0 ? `Push ${ahead} ${ahead === 1 ? "commit" : "commits"} to the remote` : "Push commits to the remote"
              }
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
              title={
                behind > 0
                  ? `Pull ${behind} ${behind === 1 ? "commit" : "commits"} from the remote`
                  : "Pull changes from the remote"
              }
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

      {pages.length > 1 && (
        <div
          className="git-pages"
          onContextMenu={(e) => {
            e.preventDefault();
            openViewMenu(e.clientX, e.clientY);
          }}
        >
          <div className="git-page-tabs" role="tablist" aria-label="Git views">
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                className="git-page-tab"
                aria-selected={shown === p}
                title={PAGES[p].title}
                onClick={() => {
                  showPage(p);
                  el.current?.focus();
                }}
              >
                {PAGES[p].label}
                {p === "changes" && allItems.length > 0 && <span className="git-page-count">{allItems.length}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {onHistory ? (
        <>
          <div className="git-history-bar">
            <button
              type="button"
              className="git-history-scope"
              aria-pressed={histAll}
              title={histAll ? "Show the current branch only (A)" : "Show all branches (A)"}
              onClick={() => setHistAll((v) => !v)}
            >
              All branches
            </button>
            <button
              type="button"
              className="git-remote-btn"
              aria-label="History view options"
              aria-haspopup="menu"
              title="History view options"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openViewMenu(r.left, r.bottom + 2);
              }}
            >
              <Ellipsis />
            </button>
          </div>
          <GitHistory
            commits={commits}
            rows={histRows}
            failed={histFailed}
            onRetry={() => setHistTry((n) => n + 1)}
            cursor={total ? cur : -1}
            lines={graphLines}
            onRow={(i) => {
              setHistCursor(i);
              el.current?.focus();
              activateHist(histRows[i]);
            }}
          />
        </>
      ) : onStashPage ? (
        <GitStash
          ref={stashKeys}
          note={stashNote}
          onNote={setStashNote}
          load={loadStashes!}
          run={onStash!}
          dirty={allItems.length > 0}
          rev={gitRev}
          onFocusPanel={() => el.current?.focus()}
        />
      ) : (
        <>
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
            <div className="git-changes-empty">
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
                      <span className="git-add-count">+{stagedAdded}</span>{" "}
                      <span className="git-del-count">−{stagedRemoved}</span>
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
        </>
      )}

      {menu && <ContextMenu at={{ x: menu.x, y: menu.y }} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
};

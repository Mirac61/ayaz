import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArchiveRestore, Copy, Trash2 } from "lucide-react";
import type { StashEntry } from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import { ago } from "../editor/blame";

export type StashOp = "push" | "pop" | "apply" | "drop";

export interface StashKeys {
  // true when the key belonged to the stash page
  onKey(key: string): boolean;
}

// git's "On main: " and "WIP on main: 1a2b3c4 " fill the narrow row before the part that tells entries apart
const label = (message: string) => message.replace(/^On [^:]+: /, "").replace(/^WIP on [^:]+: \w+ /, "WIP: ");

interface Props {
  load(): Promise<StashEntry[]>;
  // arg: the note for push, else the entry's hash. Reports its own errors; false when it failed.
  run(op: StashOp, arg: string): Promise<boolean>;
  // there are changes to put away
  dirty: boolean;
  rev: number;
  note: string;
  onNote: React.Dispatch<React.SetStateAction<string>>;
  onFocusPanel(): void;
}

export const GitStash = React.forwardRef<StashKeys, Props>(({ load, run, dirty, rev, note, onNote, onFocusPanel }, ref) => {
  // null until the first list is back
  const [list, setList] = useState<StashEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<StashEntry | null>(null);
  const [own, setOwn] = useState(0);
  const rows = useRef<HTMLDivElement>(null);
  const cur = Math.max(0, Math.min(cursor, (list?.length ?? 0) - 1));

  useEffect(() => {
    let stale = false;
    load().then(
      (l) => {
        if (!stale) {
          setList(l);
          setFailed(false);
        }
      },
      () => {
        if (!stale) {
          setList([]);
          setFailed(true);
        }
      },
    );
    return () => {
      stale = true;
    };
  }, [load, rev, own]);

  useEffect(() => {
    (rows.current?.children[cur] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
  }, [cur]);

  const act = async (op: StashOp, arg: string) => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      const ok = await run(op, arg);
      if (ok && op === "push") {
        // not what was typed since the push started
        onNote((now) => (now === arg ? "" : now));
      }
    } finally {
      setBusy(false);
      setOwn((n) => n + 1);
    }
  };

  const closeConfirm = () => {
    setConfirm(null);
    onFocusPanel();
  };

  useImperativeHandle(ref, () => ({
    onKey(key) {
      // the same answers as the discard question on the Changes page
      if (confirm) {
        // Tab moves between Delete and Cancel
        if (key === "Tab") {
          return false;
        }
        if (key === "Enter" || key === "y" || key === "d") {
          closeConfirm();
          void act("drop", confirm.hash);
        } else if (key === "Escape" || key === "n") {
          closeConfirm();
        }
        return true;
      }
      const entry = list?.[cur];
      switch (key) {
        case "j":
        case "ArrowDown":
          setCursor(Math.min((list?.length ?? 1) - 1, cur + 1));
          return true;
        case "k":
        case "ArrowUp":
          setCursor(Math.max(0, cur - 1));
          return true;
        case "p":
          if (entry) {
            void act("pop", entry.hash);
          }
          return true;
        case "a":
          if (entry) {
            void act("apply", entry.hash);
          }
          return true;
        case "x":
          if (entry) {
            setConfirm(entry);
          }
          return true;
        default:
          return false;
      }
    },
  }));

  const button = (label: string, key: string, icon: React.ReactNode, onClick: () => void) => (
    <button
      type="button"
      className="git-remote-btn"
      aria-label={label}
      title={`${label} (${key})`}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {icon}
    </button>
  );

  return (
    <div className="git-stash">
      {confirm && (
        <div className="git-confirm-discard">
          <div className="git-confirm-text">
            Delete the stash <strong>{label(confirm.message)}</strong>?
          </div>
          <div className="git-confirm-sub">This cannot be undone.</div>
          <div
            className="git-confirm-actions"
            // WebKit on macOS leaves buttons out of the Tab order
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                const [del, cancel] = e.currentTarget.querySelectorAll("button");
                (e.target === del ? cancel : del).focus();
              }
            }}
          >
            <button
              type="button"
              autoFocus
              className="git-confirm-btn danger"
              onClick={() => {
                closeConfirm();
                void act("drop", confirm.hash);
              }}
            >
              Delete (Enter)
            </button>
            <button type="button" className="git-confirm-btn" onClick={closeConfirm}>
              Cancel (Esc)
            </button>
          </div>
        </div>
      )}

      {failed && (
        <div className="git-history-note" role="alert">
          <span>Could not load the stashes</span>
          <button type="button" className="git-action-btn" onClick={() => setOwn((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {!failed && list?.length === 0 && (
        <div className="git-changes-empty">
          <div className="empty-title">No stashes</div>
          <div className="empty-sub">Stashing puts your changes aside without a commit</div>
        </div>
      )}
      <div ref={rows} className="git-stash-list" role="list" aria-label="Stashes" hidden={!list?.length}>
        {list?.map((s, i) => (
          <div
            key={s.hash}
            role="listitem"
            className={`git-change-row git-stash-row${i === cur ? " cursor" : ""}`}
            title={`${s.message} · ${ago(s.time)}`}
            onClick={() => {
              setCursor(i);
              onFocusPanel();
            }}
          >
            <span className="git-stash-index">{i}</span>
            <span className="git-change-path">{label(s.message)}</span>
            <span className="git-stash-time">{ago(s.time)}</span>
            <span className="git-stash-actions">
              {button("Bring back and remove", "p", <ArchiveRestore />, () => void act("pop", s.hash))}
              {button("Apply and keep", "a", <Copy />, () => void act("apply", s.hash))}
              {button("Delete stash", "x", <Trash2 />, () => setConfirm(s))}
            </span>
          </div>
        ))}
      </div>
      <form
        className="git-commit-box git-stash-new"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) {
            void act("push", note);
          }
        }}
      >
        <input
          className="git-commit-input git-stash-note"
          aria-label="Stash note"
          placeholder="Stash note (optional)"
          value={note}
          onChange={(e) => onNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onFocusPanel();
            }
          }}
        />
        <button
          type="submit"
          className="git-commit-btn"
          disabled={!dirty || busy}
          title={dirty ? "Put all changes away, new files too" : "No changes to stash"}
        >
          Stash changes
        </button>
      </form>
    </div>
  );
});

import React, { useEffect, useMemo, useRef } from "react";
import type { LogCommit } from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import { ago } from "../editor/blame";
import { layout, type GraphSeg } from "../core/gitGraph";

// Lane colours come from existing theme tokens, in turn.
const LANES = ["--accent", "--insert", "--visual", "--warning", "--git-mod", "--error"];
const COL = 12;
export const ROW = 22;

const laneColor = (i: number) => `var(${LANES[i % LANES.length]})`;
const x = (i: number) => i * COL + COL / 2;

// Straight pieces between the row's top edge, its node line (ROW / 2) and its bottom edge.
function segPoints(s: GraphSeg, lane: number): [number, number, number, number, number] {
  const mid = ROW / 2;
  switch (s.kind) {
    case "up":
      return [x(s.from), 0, x(lane), mid, s.from];
    case "down":
      return [x(lane), mid, x(s.to), ROW, s.to];
    case "through":
      return [x(s.from), 0, x(s.to), ROW, s.from];
  }
}

interface Props {
  commits: LogCommit[];
  open: boolean;
  failed: boolean;
  onRetry(): void;
  all: boolean;
  // index of the cursor row among the commits, or -1
  cursor: number;
  // the section fills the panel (no changes above it)
  alone: boolean;
  onToggle(): void;
  onAll(): void;
  onCursor(i: number): void;
}

export const GitHistory: React.FC<Props> = ({
  commits,
  open,
  failed,
  all,
  cursor,
  alone,
  onToggle,
  onAll,
  onCursor,
  onRetry,
}) => {
  const graph = useMemo(() => layout(commits.map((c) => ({ hash: c.hash, parents: c.parents ?? [] }))), [commits]);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cursor >= 0) {
      (list.current?.children[cursor] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [cursor]);

  return (
    <div className={`git-history${alone ? " alone" : ""}`}>
      <div className="git-history-header">
        <button
          type="button"
          className="git-history-title"
          aria-expanded={open}
          title={open ? "Collapse history (H)" : "Expand history (H)"}
          onClick={onToggle}
        >
          <span className="branch-caret" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          History
        </button>
        {open && (
          <button
            type="button"
            className="git-action-btn"
            aria-pressed={all}
            title={all ? "Show the current branch only (A)" : "Show all branches (A)"}
            onClick={onAll}
          >
            All branches
          </button>
        )}
      </div>
      {open && failed && (
        <div className="git-history-header" role="alert">
          <span>Could not load history</span>
          <button type="button" className="git-action-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}
      {open && (
        <div ref={list} className="git-history-list" role="list" aria-label="Commit history">
          {commits.map((c, i) => {
            const row = graph.rows[i];
            const w = graph.width * COL;
            return (
              <div
                key={c.hash}
                role="listitem"
                className={`git-history-row${i === cursor ? " cursor" : ""}`}
                title={`${c.author} · ${ago(c.time)} · ${c.short}`}
                onClick={() => onCursor(i)}
              >
                <svg className="git-graph" width={w} height={ROW} viewBox={`0 0 ${w} ${ROW}`} aria-hidden="true">
                  {row.segs.map((s, n) => {
                    const [x1, y1, x2, y2, lane] = segPoints(s, row.lane);
                    return <line key={n} x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: laneColor(lane) }} />;
                  })}
                  <circle cx={x(row.lane)} cy={ROW / 2} r={3.5} style={{ fill: laneColor(row.lane) }} />
                </svg>
                <span className="git-history-subject">{c.subject}</span>
                {c.refs && c.refs.length > 0 && <span className="git-history-refs">{c.refs.join(", ")}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

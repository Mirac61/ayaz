import React, { useEffect, useMemo, useRef } from "react";
import type { CommitFile, LogCommit } from "../core/backend";
import { ago } from "../editor/blame";
import { layout, type GraphSeg } from "../core/gitGraph";

// Lane colours come from existing theme tokens, in turn.
const LANES = ["--accent", "--insert", "--visual", "--warning", "--git-mod", "--error"];
const COL = 12;
export const ROW = 22;

const laneColor = (i: number) => `var(${LANES[i % LANES.length]})`;
const x = (i: number) => i * COL + COL / 2;

// The status letters of `git show --name-status`, coloured like the change list's.
const FILE_CLASS: Record<string, string> = { A: "git-add", D: "git-del" };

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

// What the list shows: a commit, and under an opened one its files.
export type HistRow =
  { kind: "commit"; commit: LogCommit; index: number } | { kind: "file"; commit: LogCommit; index: number; file: CommitFile };

// A row's identity across a refresh or an expansion above it.
export const rowKey = (r: HistRow) => (r.kind === "commit" ? `c:${r.commit.hash}` : `f:${r.commit.hash}:${r.file.path}`);

// Where the cursor goes when the rows changed: the same row, the commit of a file that went away, else where it was.
export function cursorAfter(before: HistRow[], after: HistRow[], cursor: number): number {
  const row = before[cursor];
  if (!row) {
    return cursor;
  }
  const at = after.findIndex((r) => rowKey(r) === rowKey(row));
  if (at >= 0) {
    return at;
  }
  if (row.kind === "file") {
    const commit = after.findIndex((r) => r.kind === "commit" && r.commit.hash === row.commit.hash);
    if (commit >= 0) {
      return commit;
    }
  }
  return Math.min(cursor, Math.max(0, after.length - 1));
}

interface Props {
  // all commits, for the lanes; rows is what is listed (the commits and the files of the opened ones)
  commits: LogCommit[] | null;
  rows: HistRow[];
  failed: boolean;
  onRetry(): void;
  // index of the cursor among the rows, or -1
  cursor: number;
  lines: boolean;
  // a click on a row: a commit opens or closes, a file is shown
  onRow(i: number): void;
}

export const GitHistory: React.FC<Props> = ({ commits, rows, failed, cursor, lines, onRow, onRetry }) => {
  const graph = useMemo(() => layout((commits ?? []).map((c) => ({ hash: c.hash, parents: c.parents ?? [] }))), [commits]);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cursor >= 0) {
      (list.current?.children[cursor] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [cursor]);

  return (
    <div className="git-history">
      {failed && (
        <div className="git-history-note" role="alert">
          <span>Could not load history</span>
          <button type="button" className="git-action-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}
      {!failed && commits?.length === 0 && <div className="git-history-note">No commits yet</div>}
      <div ref={list} className="git-history-list" role="list" aria-label="Commit history">
        {rows.map((r, i) => {
          const c = r.commit;
          const row = graph.rows[r.index];
          const w = graph.width * COL;
          const cls = `git-history-row${i === cursor ? " cursor" : ""}`;
          if (r.kind === "file") {
            const name = r.file.oldPath ? `${r.file.oldPath} → ${r.file.path}` : r.file.path;
            return (
              <div
                key={`${c.hash}:${r.file.path}`}
                role="listitem"
                className={`${cls} file`}
                title={name}
                onClick={() => onRow(i)}
              >
                {lines && (
                  <svg className="git-graph" width={w} height={ROW} viewBox={`0 0 ${w} ${ROW}`} aria-hidden="true">
                    {/* the lanes that run on below the commit */}
                    {row.segs
                      .filter((s) => s.kind !== "up")
                      .map((s, n) => (
                        <line key={n} x1={x(s.to)} y1={0} x2={x(s.to)} y2={ROW} style={{ stroke: laneColor(s.to) }} />
                      ))}
                  </svg>
                )}
                <span className={`git-status ${FILE_CLASS[r.file.status] ?? "git-mod"}`}>{r.file.status}</span>
                <span className="git-history-subject">{name}</span>
              </div>
            );
          }
          const next = rows[i + 1];
          return (
            <div
              key={c.hash}
              role="listitem"
              aria-expanded={next?.kind === "file" && next.commit === c}
              className={cls}
              title={`${c.author} · ${ago(c.time)} · ${c.short}`}
              onClick={() => onRow(i)}
            >
              {lines && (
                <svg className="git-graph" width={w} height={ROW} viewBox={`0 0 ${w} ${ROW}`} aria-hidden="true">
                  {row.segs.map((s, n) => {
                    const [x1, y1, x2, y2, lane] = segPoints(s, row.lane);
                    return <line key={n} x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: laneColor(lane) }} />;
                  })}
                  <circle cx={x(row.lane)} cy={ROW / 2} r={3.5} style={{ fill: laneColor(row.lane) }} />
                </svg>
              )}
              <span className="git-history-subject">{c.subject}</span>
              {c.refs && c.refs.length > 0 && <span className="git-history-refs">{c.refs.join(", ")}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
};

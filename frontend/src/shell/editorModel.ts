import type { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { Buffer } from "../core/buffers";
import type { TermHandle } from "../terminal/terminal";
import type { ViewHandle } from "../core/viewers";

export interface Status {
  pane: number;
  path: string | null;
  dirty: boolean;
  mode: string;
  line: number;
  col: number;
  lines: number;
  eol?: "LF" | "CRLF";
  plain?: boolean; // a line too long to highlight
  indent?: string; // "Tabs" or "Spaces 4"
  words?: number; // prose files only (Markdown, text, Typst, LaTeX)
  prose?: number; // active harper-ls hit count once published
  recording?: string; // the register of the macro being recorded ("q" for qq)
  search?: string; // "3/12" for Vim's last search
  selected?: string; // the selection's size, "3 lines"; absent when nothing is selected
  blame?: string; // commit attribution for the cursor line, shown in the statusline
  info?: string; // a viewer's status (zoom, size) in place of line:col
  scopes?: { at: number; text: string }[]; // breadcrumb AST scopes
}

// A pane shows an editor (view), a terminal (term) or a viewer for images and the like (title is its file).
// Closing a terminal's pane hides the terminal, like nvim's terminal buffers: the shell runs on, <Space>fb brings it back.
export interface Pane {
  el: HTMLElement;
  view?: EditorView;
  term?: TermHandle;
  viewer?: ViewHandle;
  title?: string;
  buf: Buffer | null;
  mode: string;
  cmd?: string; // a terminal's command, "" for a shell
}

// The panes of one workspace (editors and terminals) and the buffers they show. Layout (where panes sit) is the workbench's job.
// The debugger's output: a buffer without a file (core/buffers `virtual`), opened like any path.
export const OUTPUT = "debug://output";

// Pane id of the bottom panel; split panes count up from 1.
export const PANEL = -1;

// The offset for line (1-based) and col (UTF-16 units), both clamped into the document.
export function cursorAt(doc: Text, line: number, col: number): number {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(col, 0), l.to);
}

// One side of a commit's file diff: its buffer, and the open pane that already shows that side.
export interface RevSlot {
  path: string;
  pane?: number;
}

// Which side of a commit's file diff opens first and where the other one goes. The left side is the parent, the
// right one the commit; an open side keeps its pane, and only a missing one splits off.
export interface RevPlan {
  first: RevSlot;
  second: RevSlot;
  keep: boolean; // both sides were open: nothing splits
  splitBefore: boolean; // the new pane goes left of the active one
}

export function revPanePlan(left: string, right: string, before?: number, after?: number): RevPlan {
  const at = (side: "left" | "right"): RevSlot => ({
    path: side === "right" ? right : left,
    pane: side === "right" ? after : before,
  });
  if (before !== undefined && after !== undefined) {
    return { first: at("right"), second: at("left"), keep: true, splitBefore: false };
  }
  if (before !== undefined) {
    return { first: at("left"), second: at("right"), keep: false, splitBefore: false };
  }
  return { first: at("right"), second: at("left"), keep: false, splitBefore: true };
}

const KEEP_CLOSED = 15;
// A kept buffer holds its document, syntax tree and undo history. From about this size on that is more RAM than a
// reopen costs, so such a file goes as soon as its tab closes, however recent it is.
const KEEP_CLOSED_CHARS = 1_000_000;

// The closed paths a buffer may forget: all but the newest keep, plus any over maxChars (dropIdle still spares dirty,
// used and breakpoint buffers).
export function closedEvictions(
  closed: readonly string[],
  sizeOf: (path: string) => number,
  keep = KEEP_CLOSED,
  maxChars = KEEP_CLOSED_CHARS,
): string[] {
  const cutoff = Math.max(0, closed.length - keep);
  return closed.filter((path, i) => i < cutoff || sizeOf(path) > maxChars);
}

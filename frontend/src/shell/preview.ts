import { Text } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import type { Files } from "../core/backend";
import { fileOps, toChanges, type WorkspaceEdit } from "../editor/lsp";
import { loadLanguage } from "../lang/registry";
import { highlightStyle } from "../theme/cm-theme";

// A run of text and the CSS class the editor's highlight style gives it ("" for none).
export type Span = [text: string, cls: string];

// What a picker shows beside the cursor item: a file's start, or the lines around a search hit.
export interface Preview {
  title: string;
  badge?: string; // right-aligned meta label in the preview header, e.g. "preview"
  text: string;
  first: number; // line number of the first line of text, 1-based
  line?: number; // the line to point at
  more: boolean; // the file goes on after text
  spans: Span[][] | null; // text split into lines of colored runs; null: no language known
  lineNumbers?: number[]; // explicit line numbers for a diff
  lineClasses?: string[]; // row classes for a diff
  gutterLabels?: string[]; // explicit gutter text per row (e.g. "−", "+", or a line number)
  gutterClasses?: string[]; // gutter classes per row
}

export const PREVIEW_LINES = 200;

// The editor's own colors for a piece of a file. A window cut from the middle of a file may start inside a comment or a
// string and color a little wrong; the lines around a hit are the point, not the exact parse.
export async function colorLines(path: string, text: string): Promise<Span[][] | null> {
  const lang = await loadLanguage(path).catch(() => null);
  if (!lang) {
    return null;
  }
  const lines: Span[][] = [[]];
  let pos = 0;
  const put = (to: number, cls: string) => {
    const [first, ...rest] = text.slice(pos, to).split("\n");
    if (first) {
      lines[lines.length - 1].push([first, cls]);
    }
    for (const line of rest) {
      lines.push(line ? [[line, cls]] : []);
    }
    pos = to;
  };
  highlightTree(lang.language.parser.parse(text), highlightStyle, (from, to, cls) => {
    put(from, "");
    put(to, cls);
  });
  put(text.length, "");
  return lines;
}

const HEAD_BYTES = 24 * 1024;
const HIT_BYTES = 4 * 1024 * 1024; // a search hit deeper than this in a file gets no preview: the read stays small
const BEFORE = 30;
const AFTER = 70;

export async function previewFile(files: Files, path: string, line?: number): Promise<Preview | null> {
  if (!line) {
    const p = await files.preview(path, HEAD_BYTES);
    return { title: path, text: p.text, first: 1, more: p.more, spans: await colorLines(path, p.text) };
  }
  // A hit can sit anywhere, so the head won't do. Library files (absolute paths: the stdlib) are read whole, as a jump does.
  const read = path.startsWith("/") ? (await files.readText(path)).content : (await files.preview(path, HIT_BYTES)).text;
  const lines = read.split(/\r?\n/);
  if (line > lines.length) {
    return null;
  }
  const first = Math.max(1, line - BEFORE);
  const last = Math.min(lines.length, line + AFTER);
  const text = lines.slice(first - 1, last).join("\n");
  return { title: path, text, first, line, more: last < lines.length, spans: await colorLines(path, text) };
}

const DIFF_CONTEXT = 2;
const FULL_HIGHLIGHT_BYTES = 64 * 1024;

export async function previewWorkspaceEdit(root: string, path: string, source: string, edit: WorkspaceEdit): Promise<Preview> {
  const operations = fileOps(root, edit);
  const operation = operations.find((op) => op.kind === "edit" && op.path === path);
  if (!operation || operation.kind !== "edit") {
    const otherFiles = new Set(operations.map((op) => ("path" in op ? op.path : op.kind === "rename" ? op.from : ""))).size;
    const message = otherFiles
      ? `Changes ${otherFiles} file${otherFiles === 1 ? "" : "s"}; no preview for this file.`
      : "This action has no text edit preview.";
    return { title: path, badge: "preview", text: message, first: 1, more: false, spans: null };
  }

  const before = Text.of(source.split("\n"));
  const changes = toChanges(before, operation.edits);
  if (!changes.length) {
    return { title: path, badge: "preview", text: "This action has no text edit preview.", first: 1, more: false, spans: null };
  }
  let afterText = source;
  for (const change of [...changes].reverse()) {
    afterText = afterText.slice(0, change.from) + change.insert + afterText.slice(change.to);
  }
  const after = Text.of(afterText.split("\n"));
  const touchedEnd = (doc: Text, from: number, to: number) => {
    const end = doc.lineAt(to);
    return to > from && end.from === to ? Math.max(doc.lineAt(from).number, end.number - 1) : end.number;
  };
  const groups: { first: number; last: number; from: number; to: number; endLine: number }[] = [];
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const startLine = before.lineAt(change.from).number;
    const endLine = touchedEnd(before, change.from, change.to);
    const previous = groups[groups.length - 1];
    if (previous && startLine <= previous.endLine + 1) {
      previous.last = i;
      previous.to = change.to;
      previous.endLine = endLine;
    } else {
      groups.push({ first: i, last: i, from: change.from, to: change.to, endLine });
    }
  }

  const hunks = groups.map((group) => {
    const groupChanges = changes.slice(group.first, group.last + 1);
    const priorDelta = changes.slice(0, group.first).reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
    const groupDelta = groupChanges.reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
    let oldStart = before.lineAt(group.from).number;
    // A whole-line insertion at a line start adds lines before the existing line: the old side stays empty.
    const lineInsert = groupChanges.every(
      (c) => c.from === c.to && c.insert.endsWith("\n") && before.lineAt(c.from).from === c.from,
    );
    let oldEnd = touchedEnd(before, group.from, group.to);
    if (lineInsert) {
      oldEnd = oldStart - 1;
    }
    const newFrom = group.from + priorDelta;
    const newTo = group.to + priorDelta + groupDelta;
    let newStart = after.lineAt(newFrom).number;
    let newEnd = touchedEnd(after, newFrom, newTo);
    while (oldStart <= oldEnd && newStart <= newEnd && before.line(oldStart).text === after.line(newStart).text) {
      oldStart++;
      newStart++;
    }
    while (oldStart <= oldEnd && newStart <= newEnd && before.line(oldEnd).text === after.line(newEnd).text) {
      oldEnd--;
      newEnd--;
    }
    return { oldStart, oldEnd, newStart, newEnd };
  });

  const rows: { number: number; text: string; kind: "context" | "deleted" | "added" }[] = [];
  let prevContextEnd = 0;
  for (let i = 0; i < hunks.length; i++) {
    const { oldStart, oldEnd, newStart, newEnd } = hunks[i];
    const ctxStart = Math.max(prevContextEnd + 1, oldStart - DIFF_CONTEXT);
    for (let n = ctxStart; n < oldStart; n++) {
      rows.push({ number: n, text: before.line(n).text, kind: "context" });
    }
    for (let n = oldStart; n <= oldEnd; n++) {
      rows.push({ number: n, text: before.line(n).text, kind: "deleted" });
    }
    for (let n = newStart; n <= newEnd; n++) {
      rows.push({ number: n, text: after.line(n).text, kind: "added" });
    }
    const nextOldStart = hunks[i + 1]?.oldStart ?? before.lines + 1;
    const afterStart = Math.max(oldEnd + 1, oldStart);
    const afterEnd = Math.min(nextOldStart - 1, afterStart + DIFF_CONTEXT - 1);
    for (let n = afterStart; n <= afterEnd; n++) {
      rows.push({ number: n, text: before.line(n).text, kind: "context" });
    }
    prevContextEnd = Math.max(oldEnd, afterEnd);
  }

  const visible = rows.slice(0, PREVIEW_LINES);
  const fullHighlight = source.length <= FULL_HIGHLIGHT_BYTES && afterText.length <= FULL_HIGHLIGHT_BYTES;
  const [beforeSpans, afterSpans] = fullHighlight
    ? await Promise.all([colorLines(path, source), colorLines(path, afterText)])
    : [null, null];
  const fallbackSpans = fullHighlight ? null : await colorLines(path, visible.map((row) => row.text).join("\n"));

  const added = rows.filter((row) => row.kind === "added").length;
  const deleted = rows.filter((row) => row.kind === "deleted").length;
  const otherFiles = new Set(
    operations
      .map((op) => ("path" in op ? op.path : op.kind === "rename" ? op.from : ""))
      .filter((file) => file && file !== path),
  ).size;
  return {
    title: `${path} · +${added} −${deleted}${otherFiles ? ` · ${otherFiles + 1} files` : ""}`,
    badge: "preview",
    text: visible.map((row) => row.text).join("\n"),
    first: visible[0]?.number ?? 1,
    more: rows.length > PREVIEW_LINES,
    spans: visible.map((row, i) => {
      if (fullHighlight) {
        const lineSpans = row.kind === "added" ? afterSpans?.[row.number - 1] : beforeSpans?.[row.number - 1];
        return lineSpans ?? [[row.text, ""]];
      }
      return fallbackSpans?.[i] ?? [[row.text, ""]];
    }),
    lineNumbers: visible.map((row) => row.number),
    lineClasses: visible.map((row) => (row.kind === "context" ? "" : `refactor-${row.kind}`)),
    gutterLabels: visible.map((row) => (row.kind === "deleted" ? "−" : row.kind === "added" ? "+" : String(row.number))),
    gutterClasses: visible.map((row) =>
      row.kind === "deleted" ? "refactor-marker deleted" : row.kind === "added" ? "refactor-marker added" : "",
    ),
  };
}

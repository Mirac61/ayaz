import { Vim, type CodeMirror } from "@replit/codemirror-vim";
import { indentUnit } from "@codemirror/language";
import type { ChangeSpec, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

// Ex commands codemirror-vim doesn't have (M63): :m (move lines), :t and :co (copy lines), :> and :< (shift lines),
// :retab (rewrite whitespace). Ranges are the ones it parses for every command: `:2,4m0`, `:.,+1t$`, `:'<,'>>`.

// A destination line, 0-based, -1 for "above the first line" (:m0): a number, ".", "$", and "+N" / "-N" from the cursor.
export function parseAddress(arg: string, cursor: number, last: number): number | null {
  const m = /^\s*(\d+|\.|\$)?\s*(?:([+-])\s*(\d*))?\s*$/.exec(arg);
  if (!m || (m[1] === undefined && m[2] === undefined)) {
    return null;
  }
  const base = m[1] === undefined || m[1] === "." ? cursor : m[1] === "$" ? last : Number(m[1]) - 1;
  const offset = m[2] ? (m[3] === "" ? 1 : Number(m[3])) * (m[2] === "-" ? -1 : 1) : 0;
  return base + offset;
}

// The screen column `text` ends at, a tab going to the next multiple of `tabSize`.
function columns(text: string, tabSize: number): number {
  let col = 0;
  for (const ch of text) {
    col = ch === "\t" ? col + tabSize - (col % tabSize) : col + 1;
  }
  return col;
}

// Whitespace that covers the columns [from, to): tabs where one fits on a tabstop, spaces for the rest.
function fill(from: number, to: number, tabSize: number, tabs: boolean): string {
  if (!tabs) {
    return " ".repeat(to - from);
  }
  let out = "";
  for (let col = from; col < to;) {
    const next = col + tabSize - (col % tabSize);
    if (next <= to) {
      out += "\t";
      col = next;
    } else {
      out += " ".repeat(to - col);
      col = to;
    }
  }
  return out;
}

// One line as Vim's :retab leaves it: every run of spaces and tabs that holds a tab is written again,
// with tabs when the file indents with tabs. A run of spaces alone changes only with `!`.
export function retabLine(text: string, tabSize: number, tabs: boolean, bang = false): string {
  if (!Number.isInteger(tabSize) || tabSize < 1) {
    return text;
  }
  let out = "",
    col = 0;
  for (let i = 0; i < text.length;) {
    // One column per code point, the same unit as columns() and atColumn().
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    if (ch !== " " && ch !== "\t") {
      out += ch;
      col += 1;
      i += ch.length;
      continue;
    }
    let j = i,
      end = col;
    while (j < text.length && (text[j] === " " || text[j] === "\t")) {
      end = text[j] === "\t" ? end + tabSize - (end % tabSize) : end + 1;
      j++;
    }
    const run = text.slice(i, j);
    out += run.includes("\t") || (bang && tabs) ? fill(col, end, tabSize, tabs) : run;
    col = end;
    i = j;
  }
  return out;
}

// The changes :retab makes in lines [first, last] (0-based), the whole document by default.
export function retabChanges(
  doc: Text,
  tabSize: number,
  tabs: boolean,
  [first, last]: [number, number],
  bang = false,
): ChangeSpec[] {
  const out: ChangeSpec[] = [];
  for (let n = Math.max(first, 0) + 1; n <= Math.min(last, doc.lines - 1) + 1; n++) {
    const line = doc.line(n),
      text = retabLine(line.text, tabSize, tabs, bang);
    if (text !== line.text) {
      out.push({ from: line.from, to: line.to, insert: text });
    }
  }
  return out;
}

// The offset in `text` nearest to screen column `column`; a tab has one position, its start.
function atColumn(text: string, column: number, tabSize: number): number {
  let col = 0,
    i = 0;
  for (const ch of text) {
    const next = ch === "\t" ? col + tabSize - (col % tabSize) : col + 1;
    if (next > column) {
      return i;
    }
    col = next;
    i += ch.length;
  }
  return text.length;
}

// The whole lines [first, last] (0-based) with the line break that follows them, or the one before at the end of
// the file, and the cursor on the line that takes their place.
export function deleteLines(view: EditorView, [first, last]: [number, number]) {
  if (view.state.readOnly) {
    return;
  }
  const doc = view.state.doc,
    from = last === doc.lines - 1 && first > 0 ? doc.line(first).to : doc.line(first + 1).from,
    to = last === doc.lines - 1 ? doc.length : doc.line(last + 2).from,
    line = doc.line(Math.min(first + 1, doc.lines));
  view.dispatch({ changes: { from, to }, userEvent: "delete" });
  const after = view.state.doc.line(Math.min(line.number, view.state.doc.lines));
  view.dispatch({ selection: { anchor: after.from + /^[ \t]*/.exec(after.text)![0].length } });
}

// The lines of the range as [first, last], 0-based.
const range = (cm: CodeMirror, p: { line?: number; lineEnd?: number }): [number, number] => {
  const first = p.line ?? cm.getCursor().line;
  return [first, p.lineEnd ?? first];
};

function transfer(view: EditorView, [first, last]: [number, number], dest: number, copy: boolean) {
  const doc = view.state.doc,
    n = last - first + 1;
  const text = doc.sliceString(doc.line(first + 1).from, doc.line(last + 1).to);
  if (dest < -1 || dest >= doc.lines) {
    throw new Error("Invalid address");
  }
  if (!copy && dest >= first && dest < last) {
    throw new Error("Cannot move a range of lines into itself");
  }
  // Insert after line `dest`, or at the very start for :m0.
  const at = dest < 0 ? { from: 0, insert: text + "\n" } : { from: doc.line(dest + 1).to, insert: "\n" + text };
  const changes: { from: number; to?: number; insert?: string }[] = [at];
  if (!copy) {
    // The line break that goes with the lines: the one after them, or before them at the end of the file.
    const atEnd = last + 1 === doc.lines && first > 0;
    const lines = { from: doc.line(first + 1).from, to: Math.min(doc.line(last + 1).to + 1, doc.length) };
    changes.push(atEnd ? { from: doc.line(first).to, to: doc.line(last + 1).to } : lines);
  }
  view.dispatch({ changes, userEvent: copy ? "input.copy" : "move" });
  // The cursor lands on the last line of what was moved or copied, at its first non-blank.
  const newFirst = copy || dest < first ? dest + 1 : dest - n + 1;
  const line = view.state.doc.line(newFirst + n);
  view.dispatch({ selection: { anchor: line.from + /^\s*/.exec(line.text)![0].length } });
}

function shift(view: EditorView, [first, last]: [number, number], dir: 1 | -1) {
  const unit = view.state.facet(indentUnit),
    changes: { from: number; to?: number; insert?: string }[] = [];
  for (let n = first + 1; n <= last + 1; n++) {
    const line = view.state.doc.line(n);
    if (dir > 0) {
      if (line.text.trim()) {
        changes.push({ from: line.from, insert: unit });
      }
    } else {
      const lead = /^[ \t]*/.exec(line.text)![0];
      const tab = lead.startsWith("\t");
      const cut = lead.startsWith(unit) ? unit.length : tab ? 1 : Math.min(lead.length, unit.length);
      if (cut) {
        changes.push({ from: line.from, to: line.from + cut });
      }
    }
  }
  view.dispatch({ changes, userEvent: "input.indent" });
  const line = view.state.doc.line(last + 1); // the cursor goes to the last shifted line, at its first non-blank
  view.dispatch({ selection: { anchor: line.from + /^\s*/.exec(line.text)![0].length } });
}

export function installEx() {
  // codemirror-vim reads the command name as \w+, so ":m0" arrives as the name "m0" and an empty argument.
  const dest = (cm: CodeMirror, p: { argString?: string; commandName?: string }) => {
    const arg = p.argString?.trim() || (p.commandName ?? "").replace(/^[a-zA-Z]+/, "");
    const d = parseAddress(arg, cm.getCursor().line, cm.lastLine());
    if (d === null) {
      throw new Error("Invalid address");
    }
    return d;
  };
  // codemirror-vim runs "move" for a bare range too (":12" goes to line 12), so that case stays a jump.
  Vim.defineEx("move", "m", (cm: CodeMirror, p) => {
    if (p.commandName) {
      return transfer(cm.cm6!, range(cm, p), dest(cm, p), false);
    }
    const view = cm.cm6!,
      line = view.state.doc.line(Math.min(Math.max(p.line ?? 0, 0), view.state.doc.lines - 1) + 1);
    view.dispatch({ selection: { anchor: line.from + /^\s*/.exec(line.text)![0].length }, scrollIntoView: true });
  });
  const copy = (cm: CodeMirror, p: { line?: number; lineEnd?: number; argString?: string; commandName?: string }) =>
    transfer(cm.cm6!, range(cm, p), dest(cm, p), true);
  Vim.defineEx("copy", "co", copy);
  Vim.defineEx("t", "t", copy);
  // The command name is looked up as typed, so ":m0" needs a command called "m0": the one-digit destinations
  // are registered one by one (":m12" doesn't parse, ":m 12" does).
  for (let d = 0; d <= 9; d++) {
    Vim.defineEx(`m${d}`, `m${d}`, (cm: CodeMirror, p) => transfer(cm.cm6!, range(cm, p), dest(cm, p), false));
    Vim.defineEx(`t${d}`, `t${d}`, copy);
    Vim.defineEx(`co${d}`, `co${d}`, copy);
  }
  Vim.defineEx(">", ">", (cm: CodeMirror, p) => shift(cm.cm6!, range(cm, p), 1));
  Vim.defineEx("<", "<", (cm: CodeMirror, p) => shift(cm.cm6!, range(cm, p), -1));
  // :retab rewrites the whitespace of its range, the whole file without one; :retab! takes space-only runs too.
  // The buffer changes and the saving is the user's.
  Vim.defineEx("retab", "ret", (cm: CodeMirror, p) => {
    const view = cm.cm6!;
    // A read-only revision snapshot must not change through the direct dispatch either.
    if (view.state.readOnly) {
      return;
    }
    const doc = view.state.doc,
      tabSize = view.state.tabSize,
      tabs = view.state.facet(indentUnit).includes("\t"),
      bang = (p.argString ?? "").trim().startsWith("!");
    const first = Math.max(p.line ?? 0, 0),
      last = Math.min(p.line === undefined ? doc.lines - 1 : (p.lineEnd ?? p.line), doc.lines - 1);
    // Vim keeps the screen column of the cursor, not its offset: a tab written as spaces covers more cells.
    const head = view.state.selection.main.head,
      line = doc.lineAt(head),
      start = head - line.from,
      before = columns(line.text.slice(0, start), tabSize),
      // On a tab Vim sits on its last cell, not its first.
      col = before + (line.text[start] === "\t" ? tabSize - (before % tabSize) - 1 : 0);
    const changes = retabChanges(doc, tabSize, tabs, [first, last], bang);
    if (!changes.length) {
      return;
    }
    view.dispatch({ changes, userEvent: "input.indent" });
    const now = view.state.doc.line(line.number);
    view.dispatch({ selection: { anchor: now.from + atColumn(now.text, col, tabSize) } });
  });
}

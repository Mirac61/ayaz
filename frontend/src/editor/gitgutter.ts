// Git changes in the gutter, like gitsigns: the buffer against its text at HEAD. Only the chunk diff comes from
// @codemirror/merge; the gutter, hunk jumps, preview and reset are ours.
import { Chunk, getOriginalDoc, unifiedMergeView } from "@codemirror/merge";
import { Compartment, Prec, RangeSet, StateEffect, StateField, Text, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, WidgetType, gutter, keymap, type DecorationSet } from "@codemirror/view";

export type Sign = "add" | "mod" | "del" | "deltop";

// Chunks (A = HEAD, B = buffer) → one sign per line. A deletion marks the line above it, at the top line 1.
export function signs(chunks: readonly Chunk[], doc: Text): { line: number; sign: Sign }[] {
  const out: { line: number; sign: Sign }[] = [];
  for (const c of chunks) {
    const from = Math.min(c.fromB, doc.length);
    if (c.fromB === c.toB) {
      out.push(from === 0 ? { line: 1, sign: "deltop" } : { line: doc.lineAt(from - 1).number, sign: "del" });
      continue;
    }
    const sign = c.fromA === c.toA ? "add" : "mod";
    const last = doc.lineAt(Math.min(c.endB, doc.length)).number;
    for (let l = doc.lineAt(from).number; l <= last; l++) {
      out.push({ line: l, sign });
    }
  }
  return out;
}

class Mark extends GutterMarker {
  constructor(
    readonly sign: Sign,
    readonly staged: boolean,
  ) {
    super();
    this.elementClass = `cm-git-${sign}` + (staged ? " cm-git-staged" : "");
  }
  eq(o: Mark) {
    return o.sign === this.sign && o.staged === this.staged;
  }
}
const mark = (staged: boolean) => ({
  add: new Mark("add", staged),
  mod: new Mark("mod", staged),
  del: new Mark("del", staged),
  deltop: new Mark("deltop", staged),
});
const MARKS = mark(false),
  STAGED = mark(true);

// head: the file at HEAD; index: what is staged; chunks: buffer against HEAD (all the changes), unstaged: buffer against
// the index (what <Space>hs can stage). Without anything staged (index equals head) the two are the same.
interface Git {
  head: Text;
  index: Text;
  chunks: readonly Chunk[];
  unstaged: readonly Chunk[];
  marks: RangeSet<Mark>;
}

const git = (head: Text, index: Text, chunks: readonly Chunk[], unstaged: readonly Chunk[], doc: Text): Git => {
  // A line of a change against HEAD that the buffer doesn't change against the index is staged: drawn dimmer.
  const open = head.eq(index) ? null : new Set(signs(unstaged, doc).map((x) => x.line));
  // Two chunks can mark one line (a deletion right below a change); the first wins.
  const seen = new Set<number>();
  const marks = RangeSet.of(
    signs(chunks, doc)
      .filter((x) => !seen.has(x.line) && seen.add(x.line))
      .map((x) => (open && !open.has(x.line) ? STAGED : MARKS)[x.sign].range(doc.line(x.line).from)),
  );
  return { head, index, chunks, unstaged, marks };
};

// Builds the state for a HEAD (and index) text against the buffer.
const fresh = (head: Text, index: Text, doc: Text) => {
  const chunks = Chunk.build(head, doc);
  // The same text (nothing staged) is one object, not two full copies of the file.
  const same = index.eq(head);
  return git(head, same ? head : index, chunks, same ? chunks : Chunk.build(index, doc), doc);
};

// Git's text as a Text: an index equal to HEAD shares its object, and a side equal to the buffer's own document reuses
// that. A clean file then holds no second copy at all, which matters from a few hundred KB on (see docs/03-performance).
export function gitTexts(head: string | null, index: string | null, doc?: Text): { head: Text | null; index: Text | null } {
  let h = head === null ? null : Text.of(head.split("\n"));
  let i = index === null ? null : Text.of(index.split("\n"));
  if (h && i && i.eq(h)) {
    i = h;
  }
  if (h && doc && h.eq(doc)) {
    if (i === h) {
      i = doc;
    }
    h = doc;
  }
  return { head: h, index: i };
}

// What the gutter holds for one state, for the tests that check a text is shared and not copied.
export function gitSides(s: EditorState): { head: Text; index: Text } | null {
  const g = s.field(gitField, false);
  return g ? { head: g.head, index: g.index } : null;
}

// null: no HEAD text (new file, no repository): no signs.
export const setHead = StateEffect.define<Text | null>();
// What is staged; until it is known the index counts as HEAD.
export const setIndex = StateEffect.define<Text | null>();

const gitField = StateField.define<Git | null>({
  create: () => null,
  update(g, tr) {
    for (const e of tr.effects) {
      if (e.is(setHead)) {
        g = e.value && fresh(e.value, g?.index ?? e.value, tr.state.doc);
      } else if (e.is(setIndex) && g) {
        g = fresh(g.head, e.value ?? g.head, tr.state.doc);
      }
    }
    if (g && tr.docChanged) {
      const chunks = Chunk.updateB(g.chunks, g.head, tr.state.doc, tr.changes);
      const unstaged = g.index.eq(g.head) ? chunks : Chunk.updateB(g.unstaged, g.index, tr.state.doc, tr.changes);
      g = git(g.head, g.index, chunks, unstaged, tr.state.doc);
    }
    return g;
  },
});

// The change under the cursor, opened below its last line like VS Code's peek: HEAD's lines over the buffer's, with
// buttons for the previous and next change, reset and close. Goes when the cursor or the text moves, or on Escape.
const previewField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    for (const e of tr.effects) {
      if (e.is(showPreview)) {
        return e.value
          ? Decoration.set(Decoration.widget({ widget: e.value, block: true, side: 1 }).range(e.value.at))
          : Decoration.none;
      }
    }
    return tr.docChanged || tr.selection ? Decoration.none : d;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const showPreview = StateEffect.define<Peek | null>();
const isPeeking = (s: EditorState) => s.field(previewField, false)?.size;
const closePeek = (view: EditorView) => {
  if (!isPeeking(view.state)) {
    return false;
  }
  view.dispatch({ effects: showPreview.of(null) });
  view.focus();
  return true;
};

interface PeekLine {
  kind: "del" | "add";
  a?: number;
  b?: number;
  text: string;
}

class Peek extends WidgetType {
  constructor(
    readonly at: number,
    readonly title: string,
    readonly lines: PeekLine[],
    readonly index: number,
  ) {
    super();
  }
  eq(o: Peek) {
    return o.at === this.at && o.title === this.title && JSON.stringify(o.lines) === JSON.stringify(this.lines);
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-git-preview";
    const head = box.appendChild(document.createElement("div"));
    head.className = "cm-git-preview-head";
    head.append(Object.assign(document.createElement("span"), { textContent: this.title }));
    // by the change's number, not the cursor line: a deletion marks the line before the one ]c lands on
    const go = (d: 1 | -1) => () => {
      const all = chunksOf(view.state),
        c = all[(this.index + d + all.length) % all.length];
      if (!c) {
        return;
      }
      const at = Math.min(c.fromB === c.toB ? Math.max(0, c.fromB - 1) : c.fromB, view.state.doc.length);
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
      previewHunk(view);
    };
    head.append(
      iconButton("up", "Previous change", go(-1)),
      iconButton("down", "Next change", go(1)),
      iconButton("reset", "Reset this change to HEAD", () => {
        resetHunk(view);
        view.focus();
      }),
      iconButton("close", "Close (Escape)", () => closePeek(view)),
    );
    for (const l of this.lines) {
      const row = box.appendChild(document.createElement("div"));
      row.className = l.kind;
      row.append(
        Object.assign(document.createElement("span"), { className: "num", textContent: String(l.a ?? "") }),
        Object.assign(document.createElement("span"), { className: "num", textContent: String(l.b ?? "") }),
        Object.assign(document.createElement("span"), { className: "text", textContent: l.text }),
      );
    }
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

// <Space>gd: the HEAD text inline, removed lines above the changed ones (merge's unified view), like a diff.
const diffing = new Compartment();
const diffView = (head: Text) => unifiedMergeView({ original: head, gutter: false, mergeControls: false });
export function isDiffing(s: EditorState) {
  const ext = diffing.get(s);
  return Array.isArray(ext) && ext.length > 0;
}

// For a view that takes over a stored state: its inline diff gets chunks of its own. merge caches the DOM of a deleted
// block by chunk, so two views with the same chunks take that one node from each other forever and the page freezes.
export function ownDiff(s: EditorState): EditorState {
  if (!isDiffing(s)) {
    return s;
  }
  const off = s.update({ effects: diffing.reconfigure([]) }).state;
  return off.update({ effects: diffing.reconfigure(diffView(getOriginalDoc(s))) }).state;
}

// Turns the diff on or off. false: no HEAD text to compare with.
export function toggleDiff(view: EditorView): boolean {
  const head = view.state.field(gitField, false)?.head;
  if (!isDiffing(view.state) && !head) {
    return false;
  }
  view.dispatch({ effects: diffing.reconfigure(isDiffing(view.state) || !head ? [] : diffView(head)) });
  return true;
}

// <Space>fh: the same view against an older version of the file (local history).
export function diffWith(view: EditorView, original: Text) {
  view.dispatch({ effects: diffing.reconfigure(diffView(original)) });
}

// The editor's small icon buttons: one block of the agent's edit, and the change preview.
const ICONS = {
  accept: '<path d="M20 6 9 17l-5-5"/>',
  reject: '<path d="M18 6 6 18M6 6l12 12"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  reset: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
};
function iconButton(type: keyof typeof ICONS, title: string, action: (e: MouseEvent) => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.name = type;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[type]}</svg>`;
  b.onmousedown = (e) => {
    // keeps the editor's focus and selection; the action decides
    e.preventDefault();
    action(e);
  };
  // Enter and Space come as a click without a mouse press
  b.onclick = (e) => {
    if (e.detail === 0) {
      action(e);
    }
  };
  return b;
}
const blockButton = (type: "accept" | "reject", action: (e: MouseEvent) => void) =>
  iconButton(type, type === "accept" ? "Keep this change" : "Undo this change", action);

// An edit by the agent: the file's text from before, inline, a keep and an undo button on every block; the agent panel
// decides for all files at once.
export function agentDiff(view: EditorView, original: Text) {
  view.dispatch({ effects: diffing.reconfigure(unifiedMergeView({ original, gutter: false, mergeControls: blockButton })) });
}

// also for a buffer no pane shows: its state takes the effect directly
export const noDiff = () => diffing.reconfigure([]);

export function closeDiff(view: EditorView) {
  view.dispatch({ effects: noDiff() });
}

// With a new HEAD, an open diff against HEAD compares against it (or closes when the file left HEAD).
// A diff against a history version stays.
export function headEffects(s: EditorState, head: Text | null, index: Text | null = null): StateEffect<unknown>[] {
  const effects = [setHead.of(head), setIndex.of(index)];
  if (!isDiffing(s) || getOriginalDoc(s) !== s.field(gitField, false)?.head) {
    return effects;
  }
  return [...effects, diffing.reconfigure(head ? diffView(head) : [])];
}

// Markdown only: one short stroke per line with a gap above and below, further from the text. The padding stays
// unpainted (content-box), so the gutter element keeps the line's height and the click target.
const strokes = EditorView.baseTheme({
  "&.cm-md .cm-git .cm-gutterElement": {
    padding: "3px 0",
    marginRight: "12px",
    backgroundClip: "content-box",
  },
});

export const gitGutter = [
  gitField,
  previewField,
  strokes,
  diffing.of([]),
  gutter({
    class: "cm-git",
    markers: (v) => v.state.field(gitField, false)?.marks ?? RangeSet.empty,
    domEventHandlers: {
      // a click on a change's sign opens its preview, a second one closes it
      mousedown(view, line) {
        const s = view.state;
        const c = chunkOnLine(chunksOf(s), s.doc, s.doc.lineAt(line.from).number);
        if (!c) {
          return false;
        }
        const open = isPeeking(s) && chunkAt(s) === c;
        view.dispatch({ selection: { anchor: line.from } });
        if (!open) {
          previewHunk(view);
        }
        return true;
      },
    },
  }),
  Prec.highest(keymap.of([{ key: "Escape", run: closePeek }])),
];

const chunksOf = (s: EditorState) => s.field(gitField, false)?.chunks ?? [];

// Whether the buffer has changes against HEAD, line endings aside: a file committed with CRLF isn't changed by that.
export function differsFromHead(s: EditorState): boolean {
  const g = s.field(gitField, false);
  return !!g?.chunks.length && g.head.toString().replace(/\r$/gm, "") !== s.doc.toString();
}

// The chunk on a line of the B side; a deletion counts on the line it marks and the one below.
function chunkOnLine(chunks: readonly Chunk[], doc: Text, line: number): Chunk | null {
  return (
    chunks.find((c) => {
      const from = doc.lineAt(Math.min(c.fromB, doc.length)).number;
      if (c.fromB === c.toB) {
        return line === from || line === from - 1;
      }
      return line >= from && line <= doc.lineAt(Math.min(c.endB, doc.length)).number;
    }) ?? null
  );
}

const chunkAt = (s: EditorState) => chunkOnLine(chunksOf(s), s.doc, s.doc.lineAt(s.selection.main.head).number);

// ]c / [c: the next or previous hunk's first line, wrapping around like gitsigns. false: no hunks.
export function moveHunk(view: EditorView, d: 1 | -1): boolean {
  const s = view.state,
    cur = s.doc.lineAt(s.selection.main.head).number;
  const starts = [...new Set(chunksOf(s).map((c) => s.doc.lineAt(Math.min(c.fromB, s.doc.length)).number))];
  if (!starts.length) {
    return false;
  }
  const next =
    d > 0
      ? (starts.find((l) => l > cur) ?? starts[0])
      : ([...starts].reverse().find((l) => l < cur) ?? starts[starts.length - 1]);
  const pos = s.doc.line(next).from;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  return true;
}

// <Space>hp or a click on the sign: the change under the cursor, below it. false: no change here.
export function previewHunk(view: EditorView): boolean {
  const s = view.state,
    c = chunkAt(s),
    g = s.field(gitField, false);
  if (!c || !g) {
    return false;
  }
  const lines = (t: Text, from: number, to: number) =>
    from >= to || from >= t.length ? [] : t.sliceString(from, Math.min(to, t.length)).replace(/\n$/, "").split("\n");
  const firstA = g.head.lineAt(Math.min(c.fromA, g.head.length)).number,
    firstB = s.doc.lineAt(Math.min(c.fromB, s.doc.length)).number;
  const rows: PeekLine[] = [
    ...lines(g.head, c.fromA, c.toA).map((text, i): PeekLine => ({ kind: "del", a: firstA + i, text })),
    ...lines(s.doc, c.fromB, c.toB).map((text, i): PeekLine => ({ kind: "add", b: firstB + i, text })),
  ];
  const all = chunksOf(s);
  // below the change's last line; a deletion sits below the line it marks
  const end = c.fromB === c.toB ? Math.max(0, Math.min(c.fromB, s.doc.length) - 1) : Math.min(c.endB, s.doc.length);
  const title = `Change ${all.indexOf(c) + 1} of ${all.length}`;
  view.dispatch({ effects: showPreview.of(new Peek(s.doc.lineAt(end).to, title, rows, all.indexOf(c))) });
  return true;
}

// Puts the hunk under the cursor back to HEAD, as a normal edit (undo works). false: no hunk here.
export function resetHunk(view: EditorView): boolean {
  const s = view.state,
    c = chunkAt(s),
    g = s.field(gitField, false);
  if (!c || !g) {
    return false;
  }
  const insert = g.head.sliceString(c.fromA, Math.min(c.toA, g.head.length));
  const from = Math.min(c.fromB, s.doc.length);
  view.dispatch({ changes: { from, to: Math.min(c.toB, s.doc.length), insert }, userEvent: "git.reset" });
  return true;
}

// "-a,b" or "+c,d" of a hunk header: a count of 1 is left out, 0 stays.
const span = (start: number, n: number) => (n === 1 ? `${start}` : `${start},${n}`);

// One chunk as a hunk without context ("@@ -a,b +c,d @@" and its lines) that turns text a into text b there.
// An insertion's start is the line before it, as git writes it for -U0.
export function hunkText(a: Text, b: Text, c: Chunk): string {
  const side = (doc: Text, from: number, to: number, mark: string) => {
    const text = doc.sliceString(Math.min(from, doc.length), Math.min(to, doc.length));
    const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
    const start = from === to ? doc.lineAt(Math.min(from, doc.length)).number - 1 : doc.lineAt(from).number;
    const noEol = "\\ No newline at end of file\n"; // the last line of a file without a final newline
    const body = lines.map((l, i) => `${mark}${l}\n` + (i === lines.length - 1 && !text.endsWith("\n") ? noEol : ""));
    return { start, n: lines.length, body: body.join("") };
  };
  const old = side(a, c.fromA, c.toA, "-"),
    now = side(b, c.fromB, c.toB, "+");
  return `@@ -${span(old.start, old.n)} +${span(now.start, now.n)} @@\n${old.body}${now.body}`;
}

// Where the buffer's position pos is in the index text, or null if the buffer changed it (an unstaged line).
function toIndex(g: Git, pos: number): number | null {
  let shift = 0;
  for (const c of g.unstaged) {
    if (pos >= c.toB) {
      shift += c.toA - c.fromA - (c.toB - c.fromB);
    } else if (pos >= c.fromB) {
      return null;
    }
  }
  return pos + shift;
}

// The hunk under the cursor for the index: staging (the buffer's change against the index, to be applied) or, with
// unstage, a change that is staged (HEAD against the index, to be applied in reverse). null: no such hunk here.
export function hunkPatch(view: EditorView, unstage: boolean): string | null {
  const s = view.state,
    g = s.field(gitField, false);
  if (!g) {
    return null;
  }
  const line = s.doc.lineAt(s.selection.main.head).number;
  if (!unstage) {
    const c = chunkOnLine(g.unstaged, s.doc, line);
    return c ? hunkText(g.index, s.doc, c) : null;
  }
  const at = toIndex(g, s.doc.lineAt(s.selection.main.head).from);
  if (at === null || g.head.eq(g.index)) {
    return null;
  }
  const c = chunkOnLine(Chunk.build(g.head, g.index), g.index, g.index.lineAt(Math.min(at, g.index.length)).number);
  return c ? hunkText(g.head, g.index, c) : null;
}

// The two sides of a diff split (head://<path> and <path>): changed lines marked, and a line-to-line map for scrolling.
// The chunk diff comes from @codemirror/merge, as in gitgutter.ts; the marks and the map are ours.
import { Chunk } from "@codemirror/merge";
import { StateEffect, StateField, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

// One chunk as line spans: a side with n === 0 has no lines there (an insertion or a deletion); start is then the line
// after the gap.
interface Span {
  aStart: number;
  aN: number;
  bStart: number;
  bN: number;
}

const spans = (chunks: readonly Chunk[], a: Text, b: Text): Span[] =>
  chunks.map((c) => {
    const at = (doc: Text, from: number, to: number, end: number) => ({
      start: doc.lineAt(Math.min(from, doc.length)).number,
      n: from < to ? doc.lineAt(Math.min(end, doc.length)).number - doc.lineAt(from).number + 1 : 0,
    });
    const x = at(a, c.fromA, c.toA, c.endA),
      y = at(b, c.fromB, c.toB, c.endB);
    return { aStart: x.start, aN: x.n, bStart: y.start, bN: y.n };
  });

// For every line of A (index = line - 1) the line of B to show next to it, and the other way round (1-based values).
// Lines inside a changed block point at the first line of the other side's block; an insertion or deletion has none
// there, so they point at the line before it. Unchanged lines map one to one.
export function lineMap(chunks: readonly Chunk[], docA: Text, docB: Text): { a: number[]; b: number[] } {
  const a: number[] = [],
    b: number[] = [];
  let pa = 1,
    pb = 1;
  const same = (toA: number) => {
    for (; pa < toA; pa++, pb++) {
      a.push(Math.min(pb, docB.lines));
      b.push(Math.min(pa, docA.lines));
    }
  };
  for (const s of spans(chunks, docA, docB)) {
    same(s.aStart);
    // an empty side's start already is the line after the gap
    const toB = s.bN ? s.bStart : Math.max(1, s.bStart - 1),
      toA = s.aN ? s.aStart : Math.max(1, s.aStart - 1);
    for (let i = 0; i < s.aN; i++) {
      a.push(toB);
    }
    for (let i = 0; i < s.bN; i++) {
      b.push(toA);
    }
    pa = s.aStart + s.aN;
    pb = s.bStart + s.bN;
  }
  same(docA.lines + 1);
  // A trailing run of B lines past the last A line (A shorter by an insertion at the end) is covered by its chunk; this
  // only guards a doc that ends without a chunk
  while (b.length < docB.lines) {
    b.push(docA.lines);
  }
  return { a, b };
}

const lineDeco = {
  del: Decoration.line({ class: "cm-diff-del" }),
  add: Decoration.line({ class: "cm-diff-add" }),
  mod: Decoration.line({ class: "cm-diff-mod" }),
};

// Marks for one side: A (HEAD) red for deleted and changed lines; B (the file) green for added, blue for changed.
function marks(side: "a" | "b", chunks: readonly Chunk[], docA: Text, docB: Text): DecorationSet {
  const doc = side === "a" ? docA : docB;
  const out: Range<Decoration>[] = [];
  for (const s of spans(chunks, docA, docB)) {
    const [start, n, other] = side === "a" ? [s.aStart, s.aN, s.bN] : [s.bStart, s.bN, s.aN];
    const deco = side === "a" ? lineDeco.del : other ? lineDeco.mod : lineDeco.add;
    for (let l = start; l < start + n && l <= doc.lines; l++) {
      out.push(deco.range(doc.line(l).from));
    }
  }
  return Decoration.set(out, true);
}

// The marks for both sides of a pair; the caller dispatches each to its editor.
export function diffMarks(docA: Text, docB: Text, chunks: readonly Chunk[] = Chunk.build(docA, docB)) {
  return { a: setMarks.of(marks("a", chunks, docA, docB)), b: setMarks.of(marks("b", chunks, docA, docB)), chunks };
}

const setMarks = StateEffect.define<DecorationSet>();

const diffMarksFieldRef = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setMarks)) {
        return e.value;
      }
    }
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const diffMarksField: Extension = [
  diffMarksFieldRef,
  EditorView.baseTheme({
    ".cm-diff-del": { backgroundColor: "color-mix(in srgb, var(--git-del) 16%, transparent)" },
    ".cm-diff-add": { backgroundColor: "color-mix(in srgb, var(--git-add) 16%, transparent)" },
    ".cm-diff-mod": { backgroundColor: "color-mix(in srgb, var(--git-mod) 16%, transparent)" },
  }),
];

const clearMarks = () => setMarks.of(Decoration.none);

// Marks the pairs and takes them off every other view, by what its state carries (a buffer keeps its marks when its
// pane switches to another tab, so remembering which panes were marked is not enough).
export function syncMarks(pairs: [head: EditorView, file: EditorView][], views: Iterable<EditorView>) {
  const paired = new Set<EditorView>();
  for (const [h, f] of pairs) {
    const m = diffMarks(h.state.doc, f.state.doc);
    h.dispatch({ effects: m.a });
    // a file with two sides (the merge view) is marked against the first; the sides are what shows the difference
    if (!paired.has(f)) {
      f.dispatch({ effects: m.b });
    }
    paired.add(h).add(f);
  }
  for (const v of views) {
    if (!paired.has(v) && v.state.field(diffMarksFieldRef, false)?.size) {
      v.dispatch({ effects: clearMarks() });
    }
  }
}

// The follower shows the line next to the leader's top line, not the same pixel row: an inserted block has no lines on
// the other side, so there it stands still. map: leader line → follower line.
export function followLine(lead: EditorView, follow: EditorView, map: number[]) {
  const top = topBlock(lead);
  const line = lead.state.doc.lineAt(top.from).number;
  const to = map[line - 1];
  if (!to) {
    return;
  }
  const pos = follow.state.doc.line(to).from;
  const go = () => scrollHeightToTop(follow, follow.lineBlockAt(pos).top);
  go();
  // Lines that were never drawn have estimated heights; once the jump has drawn them the position is measured again.
  const mine = (pending.get(follow) ?? 0) + 1;
  pending.set(follow, mine);
  requestAnimationFrame(() => pending.get(follow) === mine && go());
}

const pending = new WeakMap<EditorView, number>();

// Document height (as lineBlockAt measures it) at the top edge of the view; going through the screen position leaves
// the padding and the scroller's own offset out of it.
export const heightAtTop = (v: EditorView) => v.scrollDOM.getBoundingClientRect().top - v.documentTop;
// The line at the top edge; a pixel of slack, because scrollTop is rounded and a line that starts at the edge would
// read as the one above.
export const topBlock = (v: EditorView) => v.lineBlockAtHeight(heightAtTop(v) + 1);
function scrollHeightToTop(v: EditorView, height: number) {
  v.scrollDOM.scrollTop += v.documentTop + height - v.scrollDOM.getBoundingClientRect().top;
}

import { EditorSelection, EditorState, Facet, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { HighlightStyle, ensureSyntaxTree, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import type { SyntaxNode, Tree } from "@lezer/common";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import { MD_ELEMENTS, type MdElement } from "../core/settings";

const cellMd = new MarkdownIt({ html: false, linkify: true }); // a table cell's code, emphasis and links

// Markdown live preview, part 1 (ADR-0003): headings, emphasis, inline code and links read as rendered,
// their markers hidden everywhere except on the lines holding a cursor or selection.

export interface MdDeco {
  hide: [number, number][];
  marks: { from: number; to: number; cls: string }[];
  lines: { at: number; cls: string }[];
  widgets: {
    from: number;
    to: number;
    kind: "bullet" | "check" | "image" | "copy";
    checked?: boolean;
    alt?: string;
    url?: string;
    text?: string;
  }[]; // replaced by a small widget, outside active lines
}

// The elements shown rendered; the others stay source, as on a cursor line. Without a value (tests, docs) all are.
export const mdHybrid = Facet.define<readonly MdElement[], readonly MdElement[]>({
  combine: (v) => v[0] ?? MD_ELEMENTS,
  compare: (a, b) => a.length === b.length && a.every((e, i) => e === b[i]),
});

// Reading view: no line counts as active, not even the cursor's, and the document is read-only.
const setReading = StateEffect.define<boolean>();
const reading = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(setReading) ? e.value : acc), v),
  provide: (f) => [
    EditorState.readOnly.from(f),
    EditorView.editorAttributes.from(f, (on): Record<string, string> => (on ? { class: "cm-reading" } : {})),
  ],
});

// null: this state has no live preview (not a Markdown file). Otherwise the new value.
export function toggleReading(v: EditorView): boolean | null {
  const on = v.state.field(reading, false);
  if (on === undefined) {
    return null;
  }
  v.dispatch({ effects: setReading.of(!on) });
  return !on;
}

export const isReading = (state: EditorState) => state.field(reading, false) === true;
// Whether this is a Markdown buffer at all: the live preview, and with it the reading view, is only installed there.
export const isMarkdown = (state: EditorState) => state.field(reading, false) !== undefined;

// The line spans holding a cursor or selection; they show their raw source. None in the reading view.
const activeRanges = (state: EditorState) =>
  isReading(state) ? [] : state.selection.ranges.map((r) => [state.doc.lineAt(r.from).from, state.doc.lineAt(r.to).to]);

// Pure: what to hide and style in [from, to]. Plain data, so Node tests need no DOM.
export function mdDecorations(state: EditorState, from = 0, to = state.doc.length): MdDeco {
  const doc = state.doc;
  const active = activeRanges(state);
  const out: MdDeco = { hide: [], marks: [], lines: [], widgets: [] };
  const hybrid = state.facet(mdHybrid);
  // Replacing a line break isn't allowed from a ViewPlugin, and markers on a cursor line stay visible.
  const free = (a: number, b: number) =>
    a < b && !doc.sliceString(a, b).includes("\n") && !active.some(([s, e]) => a <= e && b >= s);
  // el: the element the markers belong to; one that stays source hides nothing.
  const hide = (a: number, b: number, el: MdElement) => {
    if (hybrid.includes(el) && free(a, b)) {
      out.hide.push([a, b]);
    }
  };
  const hideQuote = (a: number, b: number, el: MdElement) => hide(a, doc.sliceString(b, b + 1) === " " ? b + 1 : b, el);
  // The lines of node n inside [from, to].
  const eachLine = (n: { from: number; to: number }, f: (at: number, first: boolean) => void) => {
    const first = doc.lineAt(n.from).number;
    for (let i = Math.max(first, doc.lineAt(from).number); i <= Math.min(doc.lineAt(n.to).number, doc.lineAt(to).number); i++) {
      f(doc.line(i).from, i === first);
    }
  };
  syntaxTree(state).iterate({
    from,
    to,
    enter(n) {
      const name = n.name;
      const h = /^ATXHeading(\d)$/.exec(name);
      if (h) {
        out.lines.push({ at: doc.lineAt(n.from).from, cls: `cm-md-h${h[1]}` });
      } else if (name === "HeaderMark" && n.node.parent?.name.startsWith("ATX")) {
        const text = doc.sliceString(n.node.parent.from, n.node.parent.to);
        if (n.from === n.node.parent.from) {
          let e = n.to; // "# " → the space goes too
          while (text[e - n.node.parent.from] === " ") {
            e++;
          }
          hide(n.from, e, "headings");
        } else {
          let s = n.from; // closing "Title ##"
          while (s > n.node.parent.from && text[s - 1 - n.node.parent.from] === " ") {
            s--;
          }
          hide(s, n.to, "headings");
        }
      } else if (name === "EmphasisMark" || name === "StrikethroughMark") {
        hide(n.from, n.to, "text");
      } else if (name === "InlineCode") {
        const marks = n.node.getChildren("CodeMark");
        if (marks.length === 2) {
          out.marks.push({ from: marks[0].to, to: marks[1].from, cls: "cm-md-code" });
          hide(marks[0].from, marks[0].to, "text");
          hide(marks[1].from, marks[1].to, "text");
        }
        return false;
      } else if (name === "Link") {
        // [text](url "title"), [text][ref], [text]: hide "[" and everything from "]" on.
        const marks = n.node.getChildren("LinkMark");
        if (marks.length >= 2) {
          out.marks.push({ from: marks[0].to, to: marks[1].from, cls: "cm-md-link" });
          hide(marks[0].from, marks[0].to, "links");
          hide(marks[1].from, n.to, "links");
        }
      } else if (name === "FencedCode" || name === "CodeBlock") {
        // Fence lines stay, so line heights don't change: the opening one is the card's header with the language
        // and the copy button, the closing one its bottom padding. The code is highlighted by its own parser.
        const fences = n.node.getChildren("CodeMark"),
          closed = fences.length === 2,
          last = doc.lineAt(n.to).from;
        eachLine(n, (at, first) => {
          const fence = name === "FencedCode" && (first || (closed && at === last));
          const edge = fence ? (first ? " cm-md-fence cm-md-code-top" : " cm-md-fence cm-md-code-bottom") : "";
          out.lines.push({ at, cls: "cm-md-code-line" + edge });
          if (fence && first) {
            const code = n.node.getChild("CodeText"),
              end = doc.lineAt(at).to;
            out.widgets.push({ from: end, to: end, kind: "copy", text: code ? doc.sliceString(code.from, code.to) : "" });
          }
        });
        for (const f of fences) {
          hide(f.from, f.to, "code");
        }
        const info = n.node.getChild("CodeInfo");
        if (info) {
          out.marks.push({ from: info.from, to: info.to, cls: "cm-md-lang" });
        }
        for (const q of n.node.getChildren("QuoteMark")) {
          hideQuote(q.from, q.to, "text");
        } // quoted code: the marks sit inside it
        return false;
      } else if (name === "Table") {
        // raw rows (a table under the cursor) stay monospace
        eachLine(n, (at) => out.lines.push({ at, cls: "cm-md-table-src" }));
      } else if (name === "Blockquote") {
        if (n.node.parent?.name !== "Blockquote") {
          eachLine(n, (at) => out.lines.push({ at, cls: "cm-md-quote" }));
        } // nested: once
      } else if (name === "HorizontalRule") {
        if (hybrid.includes("text") && free(n.from, n.to)) {
          // the line stays (empty), so heights hold; the class draws the rule
          out.hide.push([n.from, n.to]);
          out.lines.push({ at: doc.lineAt(n.from).from, cls: "cm-md-hr" });
        }
      } else if (name === "QuoteMark") {
        hideQuote(n.from, n.to, "text");
      } else if (name === "ListMark" && n.node.parent?.parent?.name === "BulletList") {
        // A task item shows its checkbox instead of a bullet.
        if (n.node.nextSibling?.name === "Task") {
          hide(n.from, n.to + 1, "lists");
        } else if (hybrid.includes("lists") && free(n.from, n.to)) {
          out.widgets.push({ from: n.from, to: n.to, kind: "bullet" });
        }
      } else if (name === "TaskMarker") {
        if (hybrid.includes("lists") && free(n.from, n.to)) {
          out.widgets.push({ from: n.from, to: n.to, kind: "check", checked: doc.sliceString(n.from + 1, n.from + 2) !== " " });
        }
      } else if (name === "Image") {
        const marks = n.node.getChildren("LinkMark"),
          u = n.node.getChild("URL");
        if (marks.length >= 2 && u && hybrid.includes("images") && free(n.from, n.to)) {
          out.widgets.push({
            from: n.from,
            to: n.to,
            kind: "image",
            alt: doc.sliceString(marks[0].to, marks[1].from),
            url: doc.sliceString(u.from, u.to),
          });
        }
        return false;
      }
    },
  });
  return out;
}

export interface MdTable {
  from: number; // line start of the first row .. line end of the last
  to: number;
  head: string[];
  align: (string | null)[];
  rows: string[][];
}

// "| a | b\|c |" → ["a", "b|c"]: split on unescaped pipes, like GFM.
function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, ""),
    out: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (t[i] === "|") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += t[i];
    }
  }
  if (cur.trim()) {
    out.push(cur.trim());
  }
  return out;
}

// Pure: the top-level GFM tables of the document, as plain data. Tables inside quotes and lists stay raw in v1.
// shortcut: walks the whole tree on each update; fine for a few hundred tables, limit to the viewport if big.md hurts (K5).
export interface MdHeading {
  level: number;
  text: string; // the title without # marks or closing #s
  from: number;
  line: number;
}

export interface MdOutline {
  headings: MdHeading[];
  complete: boolean; // false when the tree stops before the end of the document: only its beginning is listed
}

// Pure: the outline of an already parsed tree. The headings are # lines and setext ones, so a # in a code block is
// none; the outline is complete when the tree reaches the end of the document.
export function outlineOf(state: EditorState, tree: Tree): MdOutline {
  const doc = state.doc,
    out: MdHeading[] = [];
  tree.iterate({
    enter(n) {
      const m = /^(ATX|Setext)Heading(\d)$/.exec(n.name);
      if (!m) {
        return !/Code|HTMLBlock/.test(n.name);
      }
      const src = doc.sliceString(n.from, n.to);
      const text =
        m[1] === "ATX"
          ? src.replace(/^#{1,6}[ \t]*/, "").replace(/(^|[ \t]+)#+[ \t]*$/, "")
          : src.replace(/\n[ \t]*[=-]+[ \t]*$/, "").replace(/\s*\n\s*/g, " ");
      if (text.trim()) {
        out.push({ level: Number(m[2]), text: text.trim(), from: n.from, line: doc.lineAt(n.from).number });
      }
      return false;
    },
  });
  return { headings: out, complete: tree.length >= doc.length };
}

// The document's headings and whether the scan saw all of it. The parse gets 200 ms on this turn rather than the
// whole file at once; the rest follows in the background and the next scan picks it up.
export function mdOutline(state: EditorState): MdOutline {
  return outlineOf(state, ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state));
}

export function mdTables(state: EditorState): MdTable[] {
  const doc = state.doc,
    out: MdTable[] = [];
  syntaxTree(state).iterate({
    enter(n) {
      if (n.name !== "Table") {
        return n.name === "Document";
      }
      const first = doc.lineAt(n.from),
        last = doc.lineAt(n.to);
      if (last.number - first.number < 1) {
        return false;
      }
      const head = cells(first.text),
        width = head.length;
      const row = (i: number) => Array.from({ length: width }, (_, c) => cells(doc.line(i).text)[c] ?? "");
      const align = row(first.number + 1).map((d) =>
        /^:-+:$/.test(d) ? "center" : /^-+:$/.test(d) ? "right" : /^:-+$/.test(d) ? "left" : null,
      );
      const rows: string[][] = [];
      for (let i = first.number + 2; i <= last.number; i++) {
        rows.push(row(i));
      }
      out.push({ from: first.from, to: last.to, head, align, rows });
      return false;
    },
  });
  return out;
}

// The link target under pos: a Markdown link's URL, an autolink, or a bare http(s) URL in any file.
export function linkAt(state: EditorState, pos: number): string | null {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === "URL") {
      return state.doc.sliceString(n.from, n.to);
    }
    if (n.name === "Link" || n.name === "Autolink" || n.name === "Image") {
      const u = n.getChild("URL");
      return u ? state.doc.sliceString(u.from, u.to) : null;
    }
  }
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(/https?:\/\/[^\s<>()[\]"'`]+/g)) {
    const s = line.from + m.index!;
    if (pos >= s && pos < s + m[0].length) {
      return m[0].replace(/[.,;:!?]+$/, "");
    }
  }
  return null;
}

const isURL = (t: string) => /^[a-z][a-z0-9+.-]*:/i.test(t);

// A relative link target → workspace path next to `file`. null for URLs, absolute paths and paths above the root.
export function resolveLink(file: string, target: string): string | null {
  let t = target.replace(/[#?].*$/, "");
  if (!t || isURL(t) || t.startsWith("/")) {
    return null;
  }
  try {
    t = decodeURIComponent(t);
  } catch {
    /* keep it as written */
  }
  const parts = file.split("/").slice(0, -1);
  for (const p of t.split("/")) {
    if (p === "..") {
      if (!parts.length) {
        return null;
      }
      parts.pop();
    } else if (p && p !== ".") {
      parts.push(p);
    }
  }
  return parts.join("/");
}

// gx opens only real URLs in the browser; a relative file is gf's job.
export const browsable = (t: string) => isURL(t) && !/^(javascript|file|data):/i.test(t);

const hidden = Decoration.replace({});

// Where relative image paths point: the workspace ID and the open file. Without it (tests, no folder) images stay raw.
export const mdImages = Facet.define<{ ws: string; file: string }, { ws: string; file: string } | null>({
  combine: (v) => v[0] ?? null,
});

// /fs/<ws>/<path> for a relative target, null for URLs and paths outside the workspace.
export function imageSrc(ws: string, file: string, target: string): string | null {
  const p = resolveLink(file, target);
  return p ? `/fs/${encodeURIComponent(ws)}/${p.split("/").map(encodeURIComponent).join("/")}` : null;
}

class Img extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(o: Img) {
    return o.src === this.src && o.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const i = document.createElement("img");
    i.src = this.src;
    i.alt = this.alt;
    i.className = "cm-md-img";
    // pictures far below the screen are not fetched or decoded before they come near
    i.loading = "lazy";
    i.decoding = "async";
    i.addEventListener("load", () => view.requestMeasure()); // the line just grew
    return i;
  }
}

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const e = document.createElement("span");
    e.textContent = "•";
    return e;
  }
}
const bullet = Decoration.replace({ widget: new Bullet() });

// Clicking flips the x in the document, a normal transaction so undo works. A reading view only looks.
class Check extends WidgetType {
  constructor(readonly on: boolean) {
    super();
  }
  eq(o: Check) {
    return o.on === this.on;
  }
  toDOM(view: EditorView) {
    const i = document.createElement("input");
    i.type = "checkbox";
    i.checked = this.on;
    i.className = "cm-md-check";
    i.addEventListener("click", (e) => e.preventDefault()); // the redraw shows the new state
    i.addEventListener("mousedown", (e) => {
      e.preventDefault(); // no cursor move, no focus change
      const at = view.posAtDOM(i);
      if (view.state.readOnly || !/^\[[ xX]\]$/.test(view.state.doc.sliceString(at, at + 3))) {
        return;
      }
      view.dispatch({
        changes: { from: at + 1, to: at + 2, insert: view.state.doc.sliceString(at + 1, at + 2) === " " ? "x" : " " },
      });
    });
    return i;
  }
}
const LINE_H = 28; // 13 px × 1.15 font × 1.6 line height plus the cell's padding, see the theme

class TableWidget extends WidgetType {
  constructor(readonly t: MdTable) {
    super();
  }
  eq(o: TableWidget) {
    return JSON.stringify(o.t) === JSON.stringify(this.t);
  }
  // One source line per row plus the delimiter row, so the scrollbar barely jumps once it is measured.
  get estimatedHeight() {
    return (this.t.rows.length + 2) * LINE_H;
  }
  ignoreEvent() {
    return false;
  } // a click reaches the editor, puts the cursor in and shows the source
  toDOM() {
    const wrap = document.createElement("div"),
      table = wrap.appendChild(document.createElement("table"));
    wrap.className = "cm-md-table";
    const add = (parent: HTMLElement, tag: "th" | "td", row: string[]) => {
      const tr = parent.appendChild(document.createElement("tr"));
      row.forEach((text, i) => {
        const c = tr.appendChild(document.createElement(tag));
        // Markdown only: html off keeps raw HTML from files as text (Q8), DOMPurify on top. Links and images stay
        // text: a click can't reach a link in the live view (the table turns back into source under the cursor), and
        // an image would load from the app's origin or the network, where the live view leaves URLs raw (see imageSrc).
        c.innerHTML = DOMPurify.sanitize(cellMd.renderInline(text));
        for (const a of c.querySelectorAll("a")) {
          a.replaceWith(...a.childNodes);
        }
        for (const img of c.querySelectorAll("img")) {
          img.replaceWith(img.getAttribute("alt") ?? "");
        }
        if (this.t.align[i]) {
          c.style.textAlign = this.t.align[i]!;
        }
      });
    };
    add(table.createTHead(), "th", this.t.head);
    const body = table.createTBody();
    for (const r of this.t.rows) {
      add(body, "td", r);
    }
    return wrap;
  }
}

// Block widgets can't come from a ViewPlugin (ADR-0003), so tables live in a StateField.
const tables = StateField.define<DecorationSet>({
  create: (state) => tableDecos(state),
  update: (deco, tr) =>
    tr.docChanged ||
    tr.selection ||
    syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
    isReading(tr.state) !== isReading(tr.startState) ||
    tr.state.facet(mdHybrid) !== tr.startState.facet(mdHybrid)
      ? tableDecos(tr.state)
      : deco,
  provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((v) => v.state.field(f))],
});

// Vertical motion hops over a block widget, so j/k from the line next to a table would never reach it.
// A one-line step across a table lands on it instead; the table then shows its source.
const enterTables = EditorState.transactionFilter.of((tr) => {
  const sel = tr.selection;
  if (!sel || tr.docChanged || isReading(tr.startState)) {
    return tr;
  }
  const doc = tr.startState.doc,
    line = (pos: number) => doc.lineAt(pos).number;
  const was = line(tr.startState.selection.main.head),
    now = sel.main;
  let to: number | null = null;
  tr.startState.field(tables).between(0, doc.length, (from, end) => {
    if (was === line(from) - 1 && line(now.head) === line(end) + 1) {
      to = from;
    } else if (was === line(end) + 1 && line(now.head) === line(from) - 1) {
      to = end;
    }
  });
  return to === null ? tr : [tr, { selection: now.empty ? EditorSelection.cursor(to) : EditorSelection.range(now.anchor, to) }];
});

// A table holding a cursor or selection shows its raw source.
function tableDecos(state: EditorState): DecorationSet {
  if (!state.facet(mdHybrid).includes("tables")) {
    return Decoration.none;
  }
  const active = activeRanges(state);
  return Decoration.set(
    mdTables(state)
      .filter((t) => !active.some(([s, e]) => t.from <= e && t.to >= s))
      .map((t) => Decoration.replace({ widget: new TableWidget(t), block: true }).range(t.from, t.to)),
  );
}

const check = (on: boolean) => Decoration.replace({ widget: new Check(on) });

// A button at the end of an opening fence; copies the code without the fences.
class Copy extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: Copy) {
    return o.text === this.text;
  }
  toDOM() {
    const b = document.createElement("button");
    b.className = "cm-md-copy";
    // The label is drawn by CSS, so the line's text stays the source's.
    const label = (t: string) => {
      b.dataset.label = t;
      b.setAttribute("aria-label", t);
    };
    label("Copy");
    b.addEventListener("mousedown", (e) => {
      e.preventDefault(); // no cursor move, no focus change
      navigator.clipboard.writeText(this.text).then(
        () => {
          label("Copied");
          setTimeout(() => label("Copy"), 1200);
        },
        () => label("Copy failed"),
      );
    });
    return b;
  }
}

class Live {
  deco: DecorationSet;
  hidden: DecorationSet;
  constructor(v: EditorView) {
    [this.deco, this.hidden] = build(v);
  }
  update(u: ViewUpdate) {
    if (
      u.docChanged ||
      u.viewportChanged ||
      u.selectionSet ||
      isReading(u.state) !== isReading(u.startState) ||
      u.state.facet(mdHybrid) !== u.startState.facet(mdHybrid) ||
      syntaxTree(u.state) !== syntaxTree(u.startState)
    ) {
      [this.deco, this.hidden] = build(u.view);
    }
  }
}

function build(v: EditorView): [DecorationSet, DecorationSet] {
  const all: Range<Decoration>[] = [],
    hides: Range<Decoration>[] = [];
  const img = v.state.facet(mdImages);
  for (const { from, to } of v.visibleRanges) {
    const d = mdDecorations(v.state, from, to);
    for (const l of d.lines) {
      all.push(Decoration.line({ class: l.cls }).range(l.at));
    }
    for (const m of d.marks) {
      if (m.from < m.to) {
        all.push(Decoration.mark({ class: m.cls }).range(m.from, m.to));
      }
    }
    for (const [a, b] of d.hide) {
      hides.push(hidden.range(a, b));
    }
    for (const w of d.widgets) {
      if (w.kind === "copy") {
        all.push(Decoration.widget({ widget: new Copy(w.text!), side: 1 }).range(w.from));
        continue;
      }
      let deco = w.kind === "bullet" ? bullet : check(!!w.checked);
      if (w.kind === "image") {
        const src = img && imageSrc(img.ws, img.file, w.url!);
        if (!src) {
          continue;
        } // URLs and no workspace: raw source
        deco = Decoration.replace({ widget: new Img(src, w.alt!) });
      }
      hides.push(deco.range(w.from, w.to)); // atomic like hidden marks
    }
  }
  const h = Decoration.set(hides, true);
  return [Decoration.set([...all, ...hides], true), h];
}

const live = ViewPlugin.fromClass(Live, { decorations: (p) => p.deco });

// Two squares and a tick, drawn as masks so they take the button's color.
const svg = (d: string) => {
  const open =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5'" +
    " stroke-linecap='round' stroke-linejoin='round'>";
  return `url("data:image/svg+xml,${encodeURIComponent(open + d + "</svg>")}")`;
};
const copyIcon = svg(
  "<rect x='5.5' y='5.5' width='8' height='8' rx='1.5'/>" +
    "<path d='M10.5 5.5v-2a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5'/>",
);
const checkIcon = svg("<path d='M3 8.5l3 3 7-7'/>");

// Visible syntax characters (#, **, backticks, link targets) sit pale beside the text.
const paleSyntax = syntaxHighlighting(HighlightStyle.define([{ tag: [t.processingInstruction, t.url], class: "cm-md-syn" }]));

const headings = [1, 2, 3, 4, 5, 6].map((n) => `.cm-md-h${n}`);
const heading = (rest: string) => headings.map((h) => h + rest).join(", ");

const theme = EditorView.baseTheme({
  // Prose in the UI font on a column of at most 72ch, centered with its gutters right beside it.
  "&.cm-md": { "--md-scale": "1.15" },
  "&.cm-md .cm-scroller": { justifyContent: "safe center" },
  "&.cm-md .cm-content": {
    fontFamily: "var(--font-ui)",
    fontSize: "calc(1em * var(--md-scale))",
    lineHeight: "1.6",
  },
  "&.cm-md .cm-content.cm-lineWrapping": { maxWidth: "72ch" },
  "&.cm-md .cm-md-syn": { color: "var(--fg-4, #727169)" },
  [heading("")]: { fontWeight: "600", paddingTop: "0.6em" },
  // the highlighter's own bold sits on an inner span
  [heading(" span")]: { fontWeight: "600" },
  ".cm-md-h1": { fontSize: "1.6em" },
  ".cm-md-h2": { fontSize: "1.4em" },
  ".cm-md-h3": { fontSize: "1.2em" },
  ".cm-md-h4, .cm-md-h5, .cm-md-h6": { fontSize: "1.05em" },
  ".cm-md-code": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.9em",
    backgroundColor: "color-mix(in srgb, var(--fg-1, #dcd7ba) 10%, transparent)",
    borderRadius: "5px",
    padding: "1px 5px",
  },
  // Code and raw table rows keep the editor's font at its own size and the prose's line height.
  ".cm-md-code-line, .cm-md-table-src": {
    fontFamily: "var(--font-mono)",
    fontSize: "calc(1em / var(--md-scale, 1))",
    lineHeight: "calc(1em * var(--md-scale, 1) * 1.6)",
  },
  // A raw row is aligned by its padding: wrapped, its closing "|" lands alone on the next line.
  ".cm-md-table-src": { whiteSpace: "pre" },
  ".cm-md-link": { color: "var(--accent, #0a84ff)", textDecoration: "underline" },
  // One flat surface per block: no header strip, no side borders. Per-line, so every line keeps its height.
  ".cm-md-code-line": { backgroundColor: "color-mix(in srgb, var(--fg-1, #dcd7ba) 5%, transparent)" },
  ".cm-md-code-top": { borderRadius: "8px 8px 0 0" },
  ".cm-md-code-bottom": { borderRadius: "0 0 8px 8px" },
  ".cm-md-lang": { font: "11px var(--font-ui)", color: "var(--fg-3)", textTransform: "lowercase" },
  ".cm-md-quote": { borderLeft: "3px solid var(--bg-3, #3a3a3d)", paddingLeft: "8px", color: "var(--fg-2, #c8c093)" },
  ".cm-md-table": { overflowX: "auto", padding: "4px 0" },
  ".cm-md-table table": { borderCollapse: "collapse" },
  // CodeMirror's wrapping lines break "anywhere", which lets a table squeeze a column to one letter
  ".cm-md-table th, .cm-md-table td": {
    border: "none",
    borderBottom: "1px solid var(--bg-3, #3a3a3d)",
    padding: "2px 10px",
    overflowWrap: "break-word",
    wordBreak: "normal",
  },
  ".cm-md-table th": { fontSize: "0.8em", fontWeight: "normal", color: "var(--fg-3)", textAlign: "left" },
  ".cm-md-table code": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.9em",
    backgroundColor: "color-mix(in srgb, var(--fg-1, #dcd7ba) 10%, transparent)",
    borderRadius: "5px",
    padding: "1px 5px",
  },
  ".cm-md-table a": { color: "var(--accent, #0a84ff)" },
  ".cm-md-check": { margin: "0 4px 0 0", verticalAlign: "middle", accentColor: "var(--accent, #0a84ff)" },
  ".cm-md-hr": { background: "linear-gradient(var(--bg-3, #3a3a3d), var(--bg-3, #3a3a3d)) center / 100% 1px no-repeat" },
  ".cm-md-img": { maxWidth: "100%", maxHeight: "400px", verticalAlign: "middle" },
  ".cm-md-fence": { color: "var(--syn-comment, #727169)", position: "relative" },
  ".cm-md-copy": {
    position: "absolute",
    right: "12px",
    top: "50%",
    transform: "translateY(-50%)",
    font: "11px/18px var(--font-ui)",
    color: "var(--fg-3)",
    background: "transparent",
    border: "none",
    padding: "0 4px",
    cursor: "default",
  },
  // Icon only: the state is told by the icon and the aria-label.
  ".cm-md-copy::before": {
    content: '""',
    display: "inline-block",
    width: "12px",
    height: "12px",
    verticalAlign: "-1px",
    backgroundColor: "currentColor",
    mask: `${copyIcon} center / contain no-repeat`,
  },
  ".cm-md-copy[data-label=Copied]::before": { mask: `${checkIcon} center / contain no-repeat` },
  ".cm-md-copy:hover": { color: "var(--fg-1)" },
  ".cm-md-copy[data-label='Copy failed']": { color: "var(--error)" },
  "&.cm-reading .cm-activeLine, &.cm-reading.cm-focused .cm-activeLine": {
    backgroundColor: "transparent",
    boxShadow: "none",
  },
});

// Hidden markers are atomic, so the mouse and CM's own motions step over them.
export const mdlive = [
  reading,
  EditorView.editorAttributes.of({ class: "cm-md" }),
  paleSyntax,
  tables,
  enterTables,
  live,
  theme,
  EditorView.atomicRanges.of((v) => v.plugin(live)?.hidden ?? Decoration.none),
];

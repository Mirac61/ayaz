import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { StateEffect, type EditorState, type Extension, type Line } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { highlightStyle } from "../theme/cm-theme";
import { settings } from "../core/settings";
import { scopesAt } from "./vim/structure";

// Sticky scroll: the lines of the functions and classes whose start has scrolled out of view stay on top,
// so you see where you are in a long function. A click on one jumps to it. "stickyScroll": false in settings.json.

const MAX = 3; // rows; deeper scopes keep only the innermost ones

// Sent by a scroll that leaves the selection alone (Vim's zt), so the cursor is checked against the new rows too.
export const revealCursor = StateEffect.define<null>();

// The header of a scope: its first line without the opening brace, the way you'd read it as a signature.
export const header = (line: string) => line.trim().replace(/\s*\{\s*$/, "");

// The header in the editor's own colors. Its line is out of view, so there is no drawn one to copy.
function colored(state: EditorState, line: Line, text: string): (string | Node)[] {
  const from = line.from + line.text.indexOf(text),
    to = from + text.length;
  const parts: (string | Node)[] = [];
  let at = from;
  const plain = (end: number) => end > at && parts.push(state.sliceDoc(at, end));
  highlightTree(
    syntaxTree(state),
    highlightStyle,
    (a, b, className) => {
      plain(a);
      parts.push(Object.assign(document.createElement("span"), { className, textContent: state.sliceDoc(a, b) }));
      at = b;
    },
    from,
    to,
  );
  plain(to);
  return parts;
}

// An overlay, not a panel: a panel takes height from the scroller, so the code jumped each time a row came or went.
// The rows paint the pane's colour, solid: the code under them must not show, and clipping the scroller instead changed
// how the glass window looked while scrolling.
// Rendering waits for an animation frame because layout can't be read during an update.
const overlay = ViewPlugin.fromClass(
  class {
    dom = document.createElement("div");
    // px of code the rows cover
    height = 0;
    frame = 0;
    // null: nothing rendered yet, so the first render also hides an empty box
    shown: string | null = null;
    parsed: unknown;
    moved = false;
    // px of one row, read from the computed style once: not on every scroll frame
    rowHeight = 0;

    constructor(readonly view: EditorView) {
      this.dom.className = "cm-sticky";
      view.dom.append(this.dom);
      view.scrollDOM.addEventListener("scroll", this.schedule, { passive: true });
      this.schedule();
    }

    schedule = () => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(this.render);
    };

    // a change can move the scopes, a reconfigure turns the setting on or off
    update(u: ViewUpdate) {
      this.moved ||= u.selectionSet || u.transactions.some((tr) => tr.effects.some((e) => e.is(revealCursor)));
      // a new size or a reconfigure can change the row height; the font size is a CSS variable, which shows as a new height
      if (u.geometryChanged || u.heightChanged || u.transactions.some((tr) => tr.reconfigured)) {
        this.rowHeight = 0;
      }
      this.schedule();
    }

    destroy() {
      cancelAnimationFrame(this.frame);
      this.view.scrollDOM.removeEventListener("scroll", this.schedule);
      this.dom.remove();
    }

    // Scopes that start above the first line the rows leave visible and still reach it are the sticky ones.
    scopes() {
      const { state, scrollDOM } = this.view;
      // no font size to read while the editor is out of the document: 0, not NaN
      const rowHeight = (this.rowHeight ||= parseFloat(getComputedStyle(scrollDOM).fontSize) * 1.6 || 0);
      // More rows cover more code, which can bring in one more scope: grow until it settles.
      for (let n = 0; ;) {
        const top = this.view.lineBlockAtHeight(scrollDOM.scrollTop + n * rowHeight);
        const found = scopesAt(state, top.from)
          .filter((s) => state.doc.lineAt(s.from).from < top.from && s.to > top.from)
          .slice(-MAX);
        if (found.length <= n) {
          return found;
        }
        n = found.length;
      }
    }

    render = () => {
      const view = this.view,
        state = view.state;
      const rows = settings().stickyScroll ? this.scopes() : [];
      const lines = rows.map((s) => ({ at: s.from, text: header(state.doc.lineAt(s.from).text) }));
      const key = lines.map((l) => `${l.at}:${l.text}`).join("\n");
      // a parse that got further brings colors the rows did not have yet
      const tree = syntaxTree(state);
      if (key !== this.shown || tree !== this.parsed) {
        this.shown = key;
        this.parsed = tree;
        this.dom.style.display = lines.length ? "" : "none";
        this.dom.replaceChildren(
          ...lines.map((l) => {
            const row = document.createElement("div");
            row.className = "cm-sticky-row";
            row.append(...colored(state, state.doc.lineAt(l.at), l.text));
            row.onmousedown = (e) => {
              e.preventDefault();
              view.dispatch({ selection: { anchor: l.at }, effects: EditorView.scrollIntoView(l.at, { y: "start" }) });
              view.focus();
            };
            return row;
          }),
        );
      }
      // panels above (breadcrumb, search) move the scroller, the font size changes the rows: both checked every time
      const top = `${view.scrollDOM.offsetTop}px`;
      this.height = this.dom.offsetHeight;
      // written only on a change, this runs on every scroll frame
      if (this.dom.style.top !== top) {
        this.dom.style.top = top;
      }
      // a jump was scrolled with the old height: rows that only came now must not lie over the cursor
      if (this.moved) {
        this.moved = false;
        const c = view.coordsAtPos(state.selection.main.head);
        const under = this.dom.getBoundingClientRect().bottom;
        if (this.height && c && c.top < under && c.bottom > view.scrollDOM.getBoundingClientRect().top) {
          view.scrollDOM.scrollTop -= under - c.top;
        }
      }
    };
  },
  // the cursor and jump targets stay clear of the rows
  { provide: (p) => EditorView.scrollMargins.of((view) => ({ top: view.plugin(p)?.height ?? 0 })) },
);

const theme = EditorView.baseTheme({
  // on the code's own ground, a hairline says where the pinned lines end
  ".cm-sticky": {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 5,
    background: "rgb(from var(--bg-1, #0c0f14) r g b / 1)",
    borderBottom: "1px solid var(--edge)",
  },
  ".cm-sticky-row": {
    padding: "0 16px",
    whiteSpace: "pre",
    overflow: "hidden",
    textOverflow: "ellipsis",
    cursor: "pointer",
    // 26px and the 1px line of the box: 27px like the headers beside it
    height: "26px",
    color: "var(--syn-fg, #dcd7ba)",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--editor-font-size, 13px)",
    lineHeight: "26px",
  },
  ".cm-sticky-row:hover": { backgroundColor: "var(--hover)" },
});

export const stickyScroll: Extension = [overlay, theme];

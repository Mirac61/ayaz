import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { LSPPlugin } from "@codemirror/lsp-client";

// Marks the other occurrences of the symbol under the cursor (textDocument/documentHighlight), once the cursor
// has rested. Typing or moving clears them at once; nothing is asked per key.

interface Pos {
  line: number;
  character: number;
}
interface Highlight {
  range: { start: Pos; end: Pos };
  kind?: number;
} // kind 3 is a write

const set = StateEffect.define<DecorationSet>();
const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    for (const e of tr.effects) {
      if (e.is(set)) {
        return e.value;
      }
    }
    return tr.docChanged || tr.selection ? Decoration.none : d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const DELAY = 350; // the cursor rests this long

const fetcher = ViewPlugin.fromClass(
  class {
    timer = 0;
    constructor(readonly view: EditorView) {}

    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet) {
        this.schedule();
      }
    }

    schedule() {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.fetch(), DELAY);
    }

    async fetch() {
      const view = this.view;
      const plugin = LSPPlugin.get(view);
      const { head, empty } = view.state.selection.main;
      if (!plugin?.client.connected || !plugin.client.serverCapabilities?.documentHighlightProvider || !empty) {
        return;
      }
      const doc = view.state.doc;
      plugin.client.sync();
      const found = await plugin.client
        .request<object, Highlight[] | null>("textDocument/documentHighlight", {
          textDocument: { uri: plugin.uri },
          position: plugin.toPosition(head, doc),
        })
        .catch(() => null);
      if (!found || view.state.doc !== doc || view.state.selection.main.head !== head) {
        return;
      } // moved on meanwhile
      const marks = found.flatMap((h) => {
        const from = plugin.fromPosition(h.range.start, doc),
          to = plugin.fromPosition(h.range.end, doc);
        const cls = h.kind === 3 ? "cm-docHighlight cm-docHighlight-write" : "cm-docHighlight";
        return from < to ? [Decoration.mark({ class: cls }).range(from, to)] : [];
      });
      if (marks.length > 1) {
        view.dispatch({ effects: set.of(Decoration.set(marks, true)) });
      } // the symbol alone isn't worth a mark
    }

    destroy() {
      clearTimeout(this.timer);
    }
  },
);

const MAX_TICKS = 200;

// A tick per line with an occurrence on the right edge, so the ones off screen show too.
const ruler = ViewPlugin.fromClass(
  class {
    dom = document.createElement("div");
    constructor(view: EditorView) {
      this.dom.className = "cm-docHighlight-ruler";
      this.dom.setAttribute("aria-hidden", "true");
      view.dom.append(this.dom);
      this.draw(view);
    }

    update(u: ViewUpdate) {
      if (u.startState.field(field) !== u.state.field(field)) {
        this.draw(u.view);
      } else if (u.geometryChanged) {
        this.place(u.view);
      }
    }

    place(view: EditorView) {
      const top = view.scrollDOM.offsetTop;
      const height = view.scrollDOM.clientHeight;
      if (height > 0) {
        this.dom.style.top = `${top}px`;
        this.dom.style.height = `${height}px`;
        this.dom.style.bottom = "auto";
      } else {
        this.dom.style.top = "0";
        this.dom.style.height = "";
        this.dom.style.bottom = "0";
      }
    }

    draw(view: EditorView) {
      this.place(view);
      const { doc } = view.state;
      const byLine = new Map<number, boolean>(); // line number -> write wins over read
      view.state.field(field).between(0, doc.length, (from, _to, mark) => {
        const line = doc.lineAt(from).number;
        const isWrite = String(mark.spec.class ?? "").includes("cm-docHighlight-write");
        if (isWrite || !byLine.has(line)) {
          byLine.set(line, isWrite);
        }
      });
      const ticks: HTMLElement[] = [];
      for (const [line, isWrite] of byLine) {
        if (ticks.length >= MAX_TICKS) {
          break;
        }
        const tick = document.createElement("div");
        tick.className = isWrite ? "cm-docHighlight-tick cm-docHighlight-tick-write" : "cm-docHighlight-tick";
        tick.style.top = `${((line - 1) / doc.lines) * 100}%`;
        ticks.push(tick);
      }
      this.dom.replaceChildren(...ticks);
    }

    destroy() {
      this.dom.remove();
    }
  },
);

const theme = EditorView.baseTheme({
  "&dark .cm-docHighlight": { backgroundColor: "rgb(255 255 255 / 0.16)", outline: "1px solid rgb(255 255 255 / 0.35)" },
  "&light .cm-docHighlight": { backgroundColor: "rgb(0 0 0 / 0.08)", outline: "1px solid rgb(0 0 0 / 0.3)" },
  ".cm-docHighlight": { borderRadius: "2px" },
  // kanagawa constant, where the symbol is assigned
  ".cm-docHighlight.cm-docHighlight-write": {
    backgroundColor: "rgb(255 160 102 / 0.28)",
    outlineColor: "rgb(255 160 102 / 0.7)",
  },
  ".cm-docHighlight-ruler": { position: "absolute", top: 0, bottom: 0, right: 0, width: "6px", pointerEvents: "none", zIndex: 3 },
  ".cm-docHighlight-tick": { position: "absolute", left: 0, right: 0, height: "3px", borderRadius: "1px" },
  "&dark .cm-docHighlight-tick": { backgroundColor: "rgb(255 255 255 / 0.6)" },
  "&light .cm-docHighlight-tick": { backgroundColor: "rgb(0 0 0 / 0.45)" },
  ".cm-docHighlight-tick.cm-docHighlight-tick-write": { backgroundColor: "rgb(255 160 102)" },
});

export const documentHighlight: Extension = [field, fetcher, ruler, theme];

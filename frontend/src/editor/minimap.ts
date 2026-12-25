import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Extension, Text } from "@codemirror/state";
import { settings } from "../core/settings";

// The whole file as small strokes at the right edge, with the visible part marked. A click or drag jumps there.
// "minimap": true in settings.json.
// shortcut: one colour, no syntax or diagnostic marks; draw the highlight classes when someone misses them.

const WIDTH = 80;
const ROW = 2; // px per line

// The line drawn in row y and the row of line n. A file taller than the map is squeezed: one line stands for several,
// so drawing costs as much as the map is high, never as much as the file is long.
export const rows = (lines: number, height: number) => {
  const count = Math.min(lines, Math.floor(height / ROW));
  return {
    count,
    lineAt: (row: number) => Math.min(lines, Math.floor((row * lines) / Math.max(count, 1)) + 1),
    rowOf: (line: number) => ((line - 1) * count) / lines,
  };
};

const plugin = ViewPlugin.fromClass(
  class {
    canvas = document.createElement("canvas");
    frame = 0;
    drawn: Text | null = null;
    size = "";

    constructor(readonly view: EditorView) {
      this.canvas.className = "cm-minimap";
      this.canvas.setAttribute("aria-hidden", "true");
      this.canvas.onpointerdown = (e) => {
        e.preventDefault();
        this.canvas.setPointerCapture(e.pointerId);
        this.jump(e);
      };
      this.canvas.onpointermove = (e) => this.canvas.hasPointerCapture(e.pointerId) && this.jump(e);
      view.dom.append(this.canvas);
      view.scrollDOM.addEventListener("scroll", this.schedule, { passive: true });
      this.schedule();
    }

    update(u: ViewUpdate) {
      if (u.docChanged || u.geometryChanged || u.viewportChanged || u.transactions.some((t) => t.reconfigured)) {
        this.schedule();
      }
    }

    destroy() {
      cancelAnimationFrame(this.frame);
      this.view.scrollDOM.removeEventListener("scroll", this.schedule);
      this.view.dom.classList.remove("cm-has-minimap");
      this.canvas.remove();
    }

    schedule = () => {
      this.frame ||= requestAnimationFrame(this.draw);
    };

    jump(e: PointerEvent) {
      const doc = this.view.state.doc;
      const map = rows(doc.lines, this.canvas.clientHeight);
      const row = Math.max(0, Math.min(map.count - 1, Math.floor(e.offsetY / ROW)));
      this.view.dispatch({ effects: EditorView.scrollIntoView(doc.line(map.lineAt(row)).from, { y: "center" }) });
    }

    draw = () => {
      this.frame = 0;
      const { view, canvas } = this;
      const on = settings().minimap;
      view.dom.classList.toggle("cm-has-minimap", on);
      canvas.style.display = on ? "" : "none";
      if (!on) {
        return;
      }
      canvas.style.top = `${view.scrollDOM.offsetTop}px`;
      const height = view.scrollDOM.clientHeight;
      const doc = view.state.doc;
      const map = rows(doc.lines, height);
      const g = canvas.getContext("2d")!;
      const colour = getComputedStyle(view.contentDOM).color;
      const size = `${height} ${devicePixelRatio} ${colour}`;
      if (doc !== this.drawn || size !== this.size) {
        this.drawn = doc;
        this.size = size;
        canvas.width = WIDTH * devicePixelRatio;
        canvas.height = height * devicePixelRatio;
        canvas.style.height = `${height}px`;
      }
      g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      g.clearRect(0, 0, WIDTH, height);
      g.fillStyle = colour;
      g.globalAlpha = 0.12;
      const first = view.lineBlockAtHeight(view.scrollDOM.scrollTop - view.documentPadding.top);
      const last = view.lineBlockAtHeight(view.scrollDOM.scrollTop + height - view.documentPadding.top);
      const top = map.rowOf(doc.lineAt(first.from).number) * ROW;
      g.fillRect(0, top, WIDTH, Math.max(ROW, map.rowOf(doc.lineAt(last.to).number + 1) * ROW - top));
      g.globalAlpha = 0.45;
      for (let row = 0; row < map.count; row++) {
        const line = doc.line(map.lineAt(row));
        const text = doc.sliceString(line.from, Math.min(line.to, line.from + WIDTH));
        // words as strokes, one px a character
        for (const word of text.matchAll(/\S+/g)) {
          g.fillRect(4 + word.index, row * ROW, word[0].length, 1);
        }
      }
    };
  },
);

const theme = EditorView.baseTheme({
  ".cm-minimap": { position: "absolute", right: 0, width: `${WIDTH}px`, zIndex: 4, cursor: "pointer" },
  // the text stays clear of the map
  "&.cm-has-minimap .cm-scroller": { marginRight: `${WIDTH}px` },
});

export const minimap: Extension = [plugin, theme];

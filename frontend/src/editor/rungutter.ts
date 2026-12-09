import { RangeSet, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, gutter } from "@codemirror/view";
import { runnables } from "../core/runnables";

// An arrow beside each Makefile target and Compose service; a click runs it in the terminal.
class Arrow extends GutterMarker {
  toDOM() {
    return Object.assign(document.createElement("span"), { className: "cm-run", textContent: "", title: "Run" });
  }
}
const arrow = new Arrow();

const theme = EditorView.baseTheme({
  ".cm-rungutter .cm-gutterElement": { width: "16px", textAlign: "center", cursor: "pointer" },
  ".cm-run": { color: "var(--status-view)" },
});

export function runGutter(path: string, run: (cmd: string) => void): Extension {
  if (!/(^|\/)((GNU)?[Mm]akefile|(docker-)?compose(\..+)?\.ya?ml)$/.test(path)) {
    return [];
  }
  const at = (v: EditorView) => runnables(path, v.state.doc.toString());
  return [
    gutter({
      class: "cm-rungutter",
      markers: (v) => RangeSet.of(at(v).map((r) => arrow.range(v.state.doc.line(r.line).from))),
      domEventHandlers: {
        mousedown(view, block) {
          const line = view.state.doc.lineAt(block.from).number;
          const r = at(view).find((x) => x.line === line);
          if (!r) {
            return false;
          }
          run(r.cmd);
          return true;
        },
      },
    }),
    theme,
  ];
}

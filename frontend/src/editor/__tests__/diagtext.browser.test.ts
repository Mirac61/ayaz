import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setDiagnostics } from "@codemirror/lint";
import { editorExtensions } from "../editor";
import { diagnosticText } from "../diagtext";

// The vim block cursor measures with side 1; a margin on the message would push it away from the line's end.
test("the cursor at a line's end stays at the text, not at the diagnostic message", () => {
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: "if () ", extensions: [editorExtensions(), diagnosticText] }),
  });
  view.dispatch(setDiagnostics(view.state, [{ from: 4, to: 5, severity: "error", message: "Expression expected." }]));
  const end = view.state.doc.length;
  expect(view.dom.querySelector(".cm-diag-text")).not.toBeNull();
  expect(Math.abs(view.coordsAtPos(end, 1)!.left - view.coordsAtPos(end, -1)!.right)).toBeLessThan(1);
  view.destroy();
  parent.remove();
});

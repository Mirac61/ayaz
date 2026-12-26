import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";
import { foldedRanges } from "@codemirror/language";
import { editorExtensions } from "../editor";

test("a click on the arrow beside a function folds it", async () => {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "function f() {\n  return 1;\n}\n",
      extensions: [...editorExtensions(), javascript()],
    }),
  });
  const arrow = () => view.dom.querySelector<HTMLElement>(".cm-foldGutter span[title='Fold line']");
  await expect.poll(arrow).not.toBeNull();
  arrow()!.click();
  expect(foldedRanges(view.state).size).toBe(1);
  view.destroy();
});

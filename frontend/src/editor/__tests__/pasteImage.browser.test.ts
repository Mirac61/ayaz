import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { expect, test, vi } from "vitest";
import { pasteImageHandler } from "../pasteImage";

// A revision side is read-only; a pasted image there must not write a file into the workspace.
test("a read-only pane ignores a pasted image", () => {
  const state = EditorState.create({ doc: "", extensions: [EditorState.readOnly.of(true)] });
  const dispatch = vi.fn();
  const preventDefault = vi.fn();
  const blob = new Blob(["png"], { type: "image/png" });
  const event = {
    clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: () => blob }] },
    preventDefault,
  } as unknown as ClipboardEvent;
  const handled = pasteImageHandler("ws", "notes.md", () => {})(event, { state, dispatch } as unknown as EditorView);
  expect(handled).toBe(false);
  expect(preventDefault).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

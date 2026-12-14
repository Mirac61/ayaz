import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { expect, test, vi } from "vitest";
import { backend } from "../../core/backend";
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

// The picture goes to the backend as the Blob itself: no base64 string of the whole image on the way.
test("a pasted image is written as the Blob", async () => {
  const state = EditorState.create({ doc: "", extensions: [] });
  const writeNew = vi.fn(async () => {});
  vi.spyOn(backend, "files").mockReturnValue({ writeNew } as unknown as ReturnType<typeof backend.files>);
  const blob = new Blob(["png"], { type: "image/png" });
  const event = {
    clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: () => blob }] },
    preventDefault: vi.fn(),
  } as unknown as ClipboardEvent;
  const say = vi.fn();
  const dispatch = vi.fn();
  expect(pasteImageHandler("ws", "notes.md", say)(event, { state, dispatch } as unknown as EditorView)).toBe(true);
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalled());
  expect(writeNew).toHaveBeenCalledWith(expect.stringMatching(/^assets\/.*\.png$/), blob);
});

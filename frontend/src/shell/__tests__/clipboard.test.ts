import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { expect, test } from "vitest";
import type { Buffer } from "../../core/buffers";
import { clipboardOrigin, clipboardOriginValid } from "../Workbench";

function fakeView(
  doc: string,
  options: { connected?: boolean; readOnly?: boolean; selection?: { anchor: number; head?: number } } = {},
) {
  let state = EditorState.create({
    doc,
    selection: options.selection,
    extensions: options.readOnly ? [EditorState.readOnly.of(true)] : [],
  });
  const view = {
    dom: { isConnected: options.connected ?? true },
    get state() {
      return state;
    },
    dispatch(tr: { selection?: { anchor: number }; changes?: { from: number; to: number; insert: string } }) {
      state = state.update(tr).state;
    },
  };
  return {
    view: view as unknown as EditorView,
    set(next: EditorState) {
      state = next;
    },
  };
}

const bufA = { path: "a.ts" } as Buffer;
const bufB = { path: "b.ts" } as Buffer;

test("a clipboard origin is captured only from the active, editable view and stays bound to its document", () => {
  const first = fakeView("one\ntwo", { selection: { anchor: 1, head: 3 } });
  const other = fakeView("other");
  let activeBuf = bufA;
  let activeView = first.view;
  const ed = { current: () => activeBuf, activeView: () => activeView };

  const origin = clipboardOrigin(ed, first.view);
  expect(origin).toMatchObject({ buf: bufA, from: 1, to: 3 });
  expect(clipboardOriginValid(ed, origin!)).toBe(true);

  // Moving the caret does not change the document.
  first.view.dispatch({ selection: { anchor: 5 } });
  expect(clipboardOriginValid(ed, origin!)).toBe(true);

  // An edit replaces the document identity.
  first.view.dispatch({ changes: { from: 0, to: 3, insert: "one!" } });
  expect(clipboardOriginValid(ed, origin!)).toBe(false);

  // Switching tab (same view, another document) or pane must not receive the pending edit.
  const fresh = fakeView("one\ntwo", { selection: { anchor: 1, head: 3 } });
  const origin2 = clipboardOrigin({ current: () => bufA, activeView: () => fresh.view }, fresh.view)!;
  fresh.set(EditorState.create({ doc: "other" }));
  expect(clipboardOriginValid({ current: () => bufA, activeView: () => fresh.view }, origin2)).toBe(false);

  activeBuf = bufB;
  expect(clipboardOriginValid(ed, origin2)).toBe(false);
  activeBuf = bufA;
  activeView = other.view;
  expect(clipboardOriginValid(ed, origin2)).toBe(false);
  activeView = first.view;
  expect(clipboardOriginValid(ed, origin!)).toBe(false);
});

test("a clipboard origin is unavailable for a read-only or disconnected editor", () => {
  const readonly = fakeView("text", { readOnly: true });
  const ed = { current: () => bufA, activeView: () => readonly.view };
  expect(clipboardOrigin(ed, readonly.view)).toBeNull();

  const detached = fakeView("text", { connected: false });
  expect(clipboardOrigin({ current: () => bufA, activeView: () => detached.view }, detached.view)).toBeNull();

  const editable = fakeView("text", { selection: { anchor: 0 } });
  const editableEd = { current: () => bufA, activeView: () => editable.view };
  const origin = clipboardOrigin(editableEd, editable.view)!;
  editable.set(EditorState.create({ doc: origin.doc, extensions: [EditorState.readOnly.of(true)] }));
  expect(clipboardOriginValid(editableEd, origin)).toBe(false);

  editable.set(EditorState.create({ doc: origin.doc }));
  expect(clipboardOriginValid(editableEd, origin)).toBe(true);
  (editable.view.dom as { isConnected: boolean }).isConnected = false;
  expect(clipboardOriginValid(editableEd, origin)).toBe(false);
});

import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import { Editors } from "./editors";

function fakeEditors(
  paneId: number,
  buf: { path: string },
  docText: string,
  formatImpl?: (p: string, c: string) => Promise<string>,
) {
  const ed = Object.create(Editors.prototype) as Editors;
  let state = EditorState.create({ doc: docText });
  const view = {
    get state() {
      return state;
    },
    dispatch(tr: { changes?: { from: number; to: number; insert: string } | { from: number; to: number; insert: string }[] }) {
      state = state.update({ changes: tr.changes }).state;
    },
  };
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: paneId,
    files: formatImpl ? { format: formatImpl } : {},
    panes: new Map([[paneId, { buf, view }]]),
  });
  return { ed, getDoc: () => state.doc.toString() };
}

test("Editors.format and Editors.cleanup skip when targetBuf no longer matches the pane buffer", async () => {
  const bufA = { path: "a.cpp" };
  const bufB = { path: "b.cpp" };
  let called = false;
  const { ed, getDoc } = fakeEditors(1, bufB, "int b=2;   \n", async () => {
    called = true;
    return "formatted";
  });

  expect(await ed.format(true, 1, bufA as any)).toBe("none");
  expect(called).toBe(false);

  ed.cleanup(1, bufA as any);
  expect(getDoc()).toBe("int b=2;   \n");

  ed.cleanup(1, bufB as any);
  expect(getDoc()).toBe("int b=2;\n");
});

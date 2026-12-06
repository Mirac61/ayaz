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

test("Editors.format skips when switching between two empty buffers sharing Text.empty", async () => {
  const bufA = { path: "a.cpp" };
  const bufB = { path: "b.cpp" };
  const ed = Object.create(Editors.prototype) as Editors;
  const state = EditorState.create({ doc: "" });
  let currentBuf = bufA;
  const pane = {
    get buf() {
      return currentBuf;
    },
    view: { state, dispatch: () => {}, plugin: () => null },
  };
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    files: {
      format: async () => {
        currentBuf = bufB; // switch to another empty buffer sharing the same Text.empty
        return "formatted";
      },
    },
    panes: new Map([[1, pane]]),
  });

  expect(await ed.format(true, 1, bufA as any)).toBe("skipped");
});

test("Editors.isPreview is true for a viewer pane, false for the editor pane that replaced it", () => {
  const ed = Object.create(Editors.prototype) as Editors;
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes: new Map([
      [1, { buf: null, view: null, mode: "view" }],
      [2, { buf: { path: "a.md" }, view: null, mode: "normal" }],
    ]),
  });
  expect(ed.isPreview(1)).toBe(true);
  expect(ed.isPreview(2)).toBe(false);
  expect(ed.isPreview(9)).toBe(false);
});

test("Editors.open shows only the newest file when two opens for one pane overlap", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const shown: { path: string }[] = [];
  const slow = { path: "a.ts" };
  const fast = { path: "b.ts" };
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes: new Map([[1, { buf: null, view: {}, mode: "normal" }]]),
    tabs: new Map(),
    sourceOpened: new Set<string>(),
    opens: new Map(),
    jumps: new Map(),
    shownResults: new Map(),
    bps: {},
    cursors: {},
    navigating: false,
    spot: () => null,
    show: (_id: number, b: { path: string }) => void shown.push(b),
    loadHead: async () => {},
    pushResults: () => {},
    replace: () => {},
    isTerm: () => false,
    buffers: {
      get: () => undefined,
      open: (p: string) => (p === "a.ts" ? new Promise((r) => setTimeout(() => r(slow), 20)) : Promise.resolve(fast)),
    },
  });
  await Promise.all([ed.open("a.ts", 1), ed.open("b.ts", 1)]);
  expect(shown.map((b) => b.path)).toEqual(["b.ts"]);
});

test("Editors.moved carries the pane's cursor to the file's new path", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const state = EditorState.create({ doc: "one\ntwo\nthree\n", selection: { anchor: 8 } });
  const b = { path: "a.ts", state };
  Object.assign(ed as unknown as Record<string, unknown>, {
    tabs: new Map([[1, ["a.ts"]]]),
    mru: ["a.ts"],
    recentKey: "k",
    panes: new Map([[1, { buf: b, view: { state }, mode: "normal" }]]),
    cursors: {},
    bps: {},
    lastEdits: new Map(),
    sourceOpened: new Set(["a.ts"]),
    open: async () => 1,
    renderTabs: () => {},
    emit: () => {},
    buffers: { list: () => [b], drop: () => {} },
    replace: () => {},
  });
  await ed.moved("a.ts", "src/a.ts");
  expect(ed.cursors["src/a.ts"]).toBe(8);
  expect(ed.cursors["a.ts"]).toBeUndefined();
});

test("a file opened twice for one pane keeps the first-display work (here: the session cursor)", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const dispatched: { selection?: { anchor: number } }[] = [];
  const state = EditorState.create({ doc: "aaaa\nbbbb\n" });
  const b = { path: "a.ts", state };
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes: new Map([
      [
        1,
        {
          buf: b,
          view: { state, dispatch: (tr: { selection?: { anchor: number } }) => void dispatched.push(tr) },
          mode: "normal",
        },
      ],
    ]),
    tabs: new Map(),
    sourceOpened: new Set<string>(),
    opens: new Map(),
    jumps: new Map(),
    shownResults: new Map(),
    bps: {},
    cursors: { "a.ts": 3 },
    navigating: false,
    spot: () => null,
    show: () => {},
    loadHead: async () => {},
    pushResults: () => {},
    replace: () => {},
    isTerm: () => false,
    buffers: { get: () => undefined, open: async () => b },
  });
  await Promise.all([ed.open("a.ts", 1), ed.open("a.ts", 1)]);
  expect(dispatched.some((tr) => tr.selection?.anchor === 3)).toBe(true);
});

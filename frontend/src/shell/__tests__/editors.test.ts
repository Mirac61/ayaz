import { EditorState } from "@codemirror/state";
import { expect, test, vi } from "vitest";
import { backend } from "../../core/backend";
import { closedEvictions, Editors, PANEL, revPanePlan } from "../editors";
import { UndoSteps } from "../undoSteps";
import { Waits } from "../waits";
import { setLanguagePacks } from "../../lang/packs";
import { NATIVE_PACKS } from "../../lang/__tests__/nativePacks";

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

// C++ is formatted only with its pack
setLanguagePacks(NATIVE_PACKS);

test("closedEvictions keeps the newest files, but not a big recent one", () => {
  const sizes: Record<string, number> = { old: 10, big: 1_000_001, mid: 20, fresh: 30 };
  expect(closedEvictions(["old", "big", "mid", "fresh"], (p) => sizes[p], 3)).toEqual(["old", "big"]);
  expect(closedEvictions(["mid", "fresh"], (p) => sizes[p], 3)).toEqual([]);
});

test("revPanePlan keeps an open side and stacks only the missing one", () => {
  // neither side is open: the commit opens, the parent splits off to its left
  expect(revPanePlan("P", "C")).toEqual({
    first: { path: "C", pane: undefined },
    second: { path: "P", pane: undefined },
    keep: false,
    splitBefore: true,
  });
  // only the parent is open: it stays, the commit splits off to its right
  expect(revPanePlan("P", "C", 7)).toEqual({
    first: { path: "P", pane: 7 },
    second: { path: "C", pane: undefined },
    keep: false,
    splitBefore: false,
  });
  // only the commit is open: it stays, the parent splits off to its left
  expect(revPanePlan("P", "C", undefined, 8)).toEqual({
    first: { path: "C", pane: 8 },
    second: { path: "P", pane: undefined },
    keep: false,
    splitBefore: true,
  });
  // both are open: each side goes back into its pane and nothing splits
  expect(revPanePlan("P", "C", 7, 8)).toEqual({
    first: { path: "C", pane: 8 },
    second: { path: "P", pane: 7 },
    keep: true,
    splitBefore: false,
  });
});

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
    panes: new Map([[1, { buf: null, view: { state: EditorState.create() }, mode: "normal" }]]),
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
    viewStates: new Map(),
    sourceOpened: new Set(["a.ts"]),
    open: async () => 1,
    renderTabs: () => {},
    emit: () => {},
    buffers: { list: () => [b], drop: () => {} },
    replace: () => {},
    alternates: new Map(),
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

test("superseded open returns null so openAt does not move the newer file's cursor", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const slow = { path: "a.ts", state: EditorState.create({ doc: "a".repeat(200) }) };
  const fast = { path: "b.ts", state: EditorState.create({ doc: "b".repeat(200) }) };
  const bDispatched: { selection?: { anchor: number } }[] = [];
  const panes = new Map<number, Record<string, unknown>>([
    [
      1,
      {
        buf: fast,
        view: { state: fast.state, dispatch: (tr: { selection?: { anchor: number } }) => void bDispatched.push(tr) },
        mode: "normal",
      },
    ],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes,
    tabs: new Map(),
    sourceOpened: new Set<string>(),
    opens: new Map(),
    jumps: new Map(),
    shownResults: new Map(),
    bps: {},
    cursors: {},
    navigating: false,
    spot: () => null,
    show: (id: number, b: { path: string; state: EditorState }) => {
      const p = panes.get(id)!;
      p.buf = b;
    },
    loadHead: async () => {},
    pushResults: () => {},
    replace: () => {},
    isTerm: () => false,
    buffers: {
      get: () => undefined,
      open: (p: string) => (p === "a.ts" ? new Promise((r) => setTimeout(() => r(slow), 20)) : Promise.resolve(fast)),
    },
  });
  await Promise.all([ed.openAt("a.ts", 1, 50), ed.openAt("b.ts", 1, 2)]);
  expect((panes.get(1)!.buf as { path: string }).path).toBe("b.ts");
  expect(bDispatched.map((tr) => tr.selection?.anchor)).toEqual([2]);
});

test("Editors.moved snapshots lastEdits so unrelated entries do not loop forever", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const lastEdits = new Map<string, number>([
    ["other.ts", 100],
    ["a.ts", 200],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    tabs: new Map(),
    mru: [],
    recentKey: "k",
    panes: new Map(),
    cursors: {},
    bps: {},
    lastEdits,
    viewStates: new Map(),
    sourceOpened: new Set<string>(),
    open: async () => 1,
    renderTabs: () => {},
    emit: () => {},
    buffers: { list: () => [], drop: () => {} },
    replace: () => {},
    alternates: new Map(),
  });
  await ed.moved("a.ts", "src/a.ts");
  expect([...lastEdits.entries()]).toEqual([
    ["other.ts", 100],
    ["src/a.ts", 200],
  ]);
});

test("open returns null if superseded while awaiting HEAD for a markdown file", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const oldMd = { path: "old.md", mtime: 1, state: EditorState.create({ doc: "hello\n" }) };
  const other = { path: "b.ts", mtime: 1, state: EditorState.create({ doc: "world\n" }) };
  let releaseHead!: () => void;
  const panes = new Map<number, Record<string, unknown>>([
    [1, { buf: oldMd, view: { state: oldMd.state, dispatch: () => {} }, mode: "normal" }],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes,
    tabs: new Map(),
    sourceOpened: new Set<string>(),
    opens: new Map(),
    jumps: new Map(),
    alternates: new Map(),
    shownResults: new Map(),
    bps: {},
    cursors: {},
    lastEdits: new Map(),
    navigating: false,
    spot: () => null,
    show: (id: number, b: { path: string; state: EditorState }) => {
      const p = panes.get(id)!;
      p.buf = b;
      p.view = { state: b.state, dispatch: () => {} };
    },
    loadHead: (p: string) => (p === "old.md" ? new Promise<void>((r) => (releaseHead = r)) : Promise.resolve()),
    pushResults: () => {},
    replace: () => {},
    isTerm: () => false,
    buffers: {
      get: () => undefined,
      open: async (p: string) => (p === "old.md" ? oldMd : other),
    },
  });
  const pendingOld = ed.open("old.md", 1);
  await new Promise((r) => setTimeout(r, 0));
  const second = await ed.open("b.ts", 1);
  releaseHead();
  expect(second).toBe(1);
  expect(await pendingOld).toBeNull();
});

test("format skips stale result when pane.view is replaced while keeping the same buffer", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const buf = { path: "main.cpp", mtime: 1, state: EditorState.create({ doc: "int main(){}" }) };
  const staleDispatches: unknown[] = [];
  const newDispatches: unknown[] = [];
  const staleView = {
    state: buf.state,
    plugin: () => null,
    dispatch: (tr: unknown) => void staleDispatches.push(tr),
  };
  const newView = {
    state: EditorState.create({ doc: "int main(){return 1;}" }),
    plugin: () => null,
    dispatch: (tr: unknown) => void newDispatches.push(tr),
  };
  const panes = new Map<number, Record<string, unknown>>([[1, { buf, view: staleView, mode: "normal" }]]);
  let releaseFormat!: (formatted: string) => void;
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes,
    files: {
      format: () => new Promise<string>((r) => (releaseFormat = r)),
    },
  });

  const pending = ed.format(true, 1);
  await new Promise((r) => setTimeout(r, 0));
  // Simulate preview -> source mount: same buffer, new EditorView.
  panes.get(1)!.view = newView;
  releaseFormat("int main() {}\n");

  expect(await pending).toBe("skipped");
  expect(staleDispatches).toEqual([]);
  expect(newDispatches).toEqual([]);
});

test("bufferList includes loaded hidden/restored buffers absent from mru without duplicating mru entries", () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const bufA = { path: "a.ts", mtime: 1, state: EditorState.create({ doc: "restored" }) };
  const bufB = { path: "b.ts", mtime: 1, state: EditorState.create({ doc: "shown" }) };
  const map = new Map([
    ["a.ts", bufA],
    ["b.ts", bufB],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    mru: ["b.ts"],
    buffers: {
      get: (p: string) => map.get(p),
      list: () => [bufA, bufB],
    },
  });
  expect(ed.bufferList().map((b) => b.path)).toEqual(["b.ts", "a.ts"]);
});

function panelExitSetup(initialActive: number) {
  const ed = Object.create(Editors.prototype) as Editors;
  Object.assign(ed, { away: new Set() });
  let focusEditor = 0;
  let focusA = 0;
  let focusB = 0;
  let disposedA = 0;
  const makeEl = () => ({
    append: () => {},
    querySelector: () => ({ remove: () => {}, classList: { contains: () => false } }),
    addEventListener: () => {},
  });
  const termA = {
    focus: () => void focusA++,
    gpu: () => {},
    dispose: () => void disposedA++,
  };
  const termB = {
    focus: () => void focusB++,
    gpu: () => {},
    dispose: () => {},
  };
  let hiddenB: { term: typeof termB; box: { dataset: Record<string, string> }; title: string; cmd: string } | undefined = {
    term: termB,
    box: { dataset: { mode: "terminal" } },
    title: "shell 2",
    cmd: "",
  };
  let latestPanelTabs: { list: string[]; cur?: string } = { list: [] };
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: initialActive,
    lastEditor: 1,
    tabsOn: true,
    tabHost: null,
    strips: [],
    dirtyTabs: "",
    mru: ["main.ts"],
    recentKey: "k",
    waits: new Waits(),
    steps: new UndoSteps(),
    jumps: new Map(),
    opens: new Map(),
    buffers: { dirty: () => [] },
    onStatus: () => {},
    onTermExit: () => {},
    onPanelTabs: (list: string[], cur: string | undefined) => {
      latestPanelTabs = { list, cur };
    },
    hidden: {
      end: () => null,
      has: (title: string) => hiddenB?.title === title,
      take: (title: string) => {
        if (hiddenB?.title !== title) {
          return undefined;
        }
        const taken = hiddenB;
        hiddenB = undefined;
        return taken;
      },
    },
    panes: new Map<number, Record<string, unknown>>([
      [
        1,
        {
          el: makeEl(),
          view: { state: EditorState.create({ doc: "hello\n" }), focus: () => void focusEditor++ },
          buf: { path: "main.ts", state: EditorState.create({ doc: "hello\n" }) },
          mode: "normal",
        },
      ],
      [PANEL, { el: makeEl(), term: termA, buf: null, mode: "terminal", title: "shell 1", cmd: "" }],
    ]),
    tabs: new Map<number, string[]>([
      [1, ["main.ts"]],
      [PANEL, ["term://shell 1", "term://shell 2"]],
    ]),
  });
  return {
    ed,
    termA,
    counts: () => ({ focusEditor, focusA, focusB, disposedA, latestPanelTabs }),
  };
}

test("panel shell exit preserves split editor focus when another panel shell remains, while explicit tab open focuses it", async () => {
  const { ed, termA, counts } = panelExitSetup(1);

  (ed as unknown as { termExited(t: unknown): void }).termExited(termA);
  await new Promise((r) => setTimeout(r, 0));

  expect(counts().disposedA).toBe(1);
  expect(ed.currentTab(PANEL)).toBe("term://shell 2");
  expect(counts().latestPanelTabs).toEqual({ list: ["term://shell 2"], cur: "term://shell 2" });
  expect(ed.active).toBe(1);
  expect(counts().focusB).toBe(0);

  await ed.open("term://shell 2", PANEL);
  expect(ed.active).toBe(PANEL);
  expect(counts().focusB).toBe(1);
});

test("panel shell exit focuses the remaining neighbor shell when the panel already had focus", async () => {
  const { ed, termA, counts } = panelExitSetup(PANEL);

  (ed as unknown as { termExited(t: unknown): void }).termExited(termA);
  await new Promise((r) => setTimeout(r, 0));

  expect(counts().disposedA).toBe(1);
  expect(ed.currentTab(PANEL)).toBe("term://shell 2");
  expect(ed.active).toBe(PANEL);
  expect(counts().focusB).toBe(1);
});

test("alternateTab switches back and forth and keeps the prior alternate when an open fails", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const bufA = { path: "a.ts", mtime: 1, state: EditorState.create({ doc: "a" }) };
  const bufB = { path: "b.ts", mtime: 1, state: EditorState.create({ doc: "b" }) };
  const panes = new Map<number, Record<string, unknown>>([
    [1, { buf: bufA, view: { state: bufA.state, dispatch: () => {} }, mode: "normal" }],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes,
    tabs: new Map([[1, ["a.ts"]]]),
    sourceOpened: new Set<string>(["a.ts"]),
    opens: new Map(),
    jumps: new Map(),
    alternates: new Map(),
    shownResults: new Map(),
    bps: {},
    cursors: {},
    lastEdits: new Map(),
    navigating: false,
    spot: () => null,
    show: (id: number, b: { path: string; state: EditorState }) => {
      const p = panes.get(id)!;
      p.buf = b;
      p.view = { state: b.state, dispatch: () => {} };
    },
    loadHead: () => Promise.resolve(),
    pushResults: () => {},
    replace: () => {},
    isTerm: () => false,
    buffers: {
      get: (p: string) => (p === "a.ts" ? bufA : p === "b.ts" ? bufB : undefined),
      open: async (p: string) => {
        if (p === "a.ts") {
          return bufA;
        }
        if (p === "b.ts") {
          return bufB;
        }
        throw new Error(`missing: ${p}`);
      },
    },
  });

  expect(await ed.alternateTab()).toBe(false);
  await ed.open("b.ts", 1);
  expect(ed.currentTab(1)).toBe("b.ts");

  await expect(ed.open("missing.ts", 1)).rejects.toThrow("missing: missing.ts");
  expect(ed.currentTab(1)).toBe("b.ts");

  // The failed open must not have overwritten "a.ts" with "b.ts".
  expect(await ed.alternateTab()).toBe(true);
  expect(ed.currentTab(1)).toBe("a.ts");
  expect(await ed.alternateTab()).toBe(true);
  expect(ed.currentTab(1)).toBe("b.ts");
});

function fakeSaveNew(existing: string[], fail?: (path: string) => Error | undefined) {
  const ed = Object.create(Editors.prototype) as Editors;
  const taken = new Set(existing);
  const written: { path: string; base64: string }[] = [];
  Object.assign(ed as unknown as Record<string, unknown>, {
    root: "/ws",
    files: {
      writeNew: async (path: string, base64: string) => {
        const err = fail?.(path);
        if (err) {
          throw err;
        }
        if (taken.has(path)) {
          throw new Error(`open ${path}: file exists`);
        }
        taken.add(path);
        written.push({ path, base64 });
      },
    },
  });
  return { ed, written };
}

test("saveNew never replaces a file: it tries -2, -3 and so on", async () => {
  const { ed, written } = fakeSaveNew(["/ws/pic-edited.png", "/ws/pic-edited-2.png"]);
  expect(await ed.saveNew("/ws/", "pic-edited.png", "AA")).toBe("/ws/pic-edited-3.png");
  expect(written).toEqual([{ path: "/ws/pic-edited-3.png", base64: "AA" }]);
});

test("saveNew gives up after 50 tries", async () => {
  const taken = Array.from({ length: 50 }, (_, i) => (i === 0 ? "/ws/p.png" : `/ws/p-${i + 1}.png`));
  const { ed, written } = fakeSaveNew(taken);
  await expect(ed.saveNew("/ws/", "p.png", "AA")).rejects.toThrow("no free name for p.png");
  expect(written).toEqual([]);
});

test("saveNew re-throws errors that are not a name clash, without the disk path", async () => {
  const { ed } = fakeSaveNew([], () => new Error("open /ws/p.png: permission denied"));
  await expect(ed.saveNew("/ws/", "p.png", "AA")).rejects.toThrow("open p.png: permission denied");
});

test("saveNew names a file without an extension too", async () => {
  const { ed, written } = fakeSaveNew(["/ws/pic"]);
  expect(await ed.saveNew("/ws/", "pic", "AA")).toBe("/ws/pic-2");
  expect(written.map((w) => w.path)).toEqual(["/ws/pic-2"]);
});

test("opening the shown viewer path again keeps its mounted viewer, so an edit survives a tab click", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const viewer = {};
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes: new Map([[1, { viewer, title: "report.pdf", mode: "normal" }]]),
    tabs: new Map([[1, ["report.pdf"]]]),
    alternates: new Map(),
    jumps: new Map(),
    opens: new Map(),
    navigating: false,
    focus: () => {},
  });
  const shown: string[] = [];
  (ed as unknown as Record<string, unknown>).showViewer = (_id: number, path: string) => shown.push(path);

  expect(await ed.open("report.pdf")).toBe(1);
  expect(shown, "a tab click must not remount the viewer").toEqual([]);
  expect((ed as unknown as { panes: Map<number, { viewer: unknown }> }).panes.get(1)!.viewer).toBe(viewer);
});

test("closing a tab forgets its viewer state; other files keep theirs", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const viewStates = new Map<string, unknown>([
    ["pic.png", { scale: 2 }],
    ["other.png", { scale: 3 }],
  ]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    active: 1,
    panes: new Map([[1, { buf: { path: "a.ts" }, mode: "normal" }]]),
    tabs: new Map([[1, ["pic.png", "a.ts"]]]),
    closed: [],
    viewStates,
    buffers: { dropIdle: () => [], get: () => undefined },
    renderTabs: () => {},
  });
  await ed.tabClose("pic.png");
  expect(viewStates.has("pic.png")).toBe(false);
  expect(viewStates.get("other.png")).toEqual({ scale: 3 });
});

test("a rename takes the alternate file along", async () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const alternates = new Map([[1, "a.ts"]]);
  Object.assign(ed as unknown as Record<string, unknown>, {
    panes: new Map(),
    tabs: new Map(),
    mru: [],
    recent: () => [],
    recentKey: "r",
    cursors: {},
    bps: {},
    lastEdits: new Map(),
    viewStates: new Map(),
    sourceOpened: new Set<string>(),
    buffers: { list: () => [], drop: () => {} },
    emit: () => {},
    alternates,
  });
  await ed.moved("a.ts", "c.ts");
  expect([...(ed as unknown as { alternates: Map<number, string> }).alternates]).toEqual([[1, "c.ts"]]);
  await ed.moved("c.ts", null);
  expect([...(ed as unknown as { alternates: Map<number, string> }).alternates]).toEqual([]);
});

test("dropImages copies each picture to assets/ next to the file and links it at the cursor", async () => {
  const { ed, written } = fakeSaveNew([]);
  const dispatch = vi.fn();
  vi.spyOn(ed, "activePath").mockReturnValue("notes/a.md");
  vi.spyOn(ed, "activeView").mockReturnValue({
    state: { readOnly: false, selection: { main: { from: 3, to: 3 } } },
    dispatch,
  } as never);
  vi.spyOn(backend, "readBase64").mockResolvedValue("QQ");
  await ed.dropImages(["/Users/x/My Shot (1).png"]);
  expect(written).toEqual([{ path: "notes/assets/My-Shot-1-.png", base64: "QQ" }]);
  expect(dispatch).toHaveBeenCalledWith({ changes: { from: 3, to: 3, insert: "![](assets/My-Shot-1-.png)" } });
});

test("dropImages does nothing outside a Markdown file", async () => {
  const { ed, written } = fakeSaveNew([]);
  vi.spyOn(ed, "activePath").mockReturnValue("a.ts");
  vi.spyOn(ed, "activeView").mockReturnValue({ state: { readOnly: false } } as never);
  await ed.dropImages(["/x/p.png"]);
  expect(written).toEqual([]);
});

test("focus leaves a hidden workspace alone, reveal goes there first", () => {
  const ed = Object.create(Editors.prototype) as Editors;
  const shown: number[] = [];
  Object.assign(ed, { away: new Set([2]), panes: new Map(), onReveal: (id: number) => shown.push(id) });
  ed.focus(2);
  expect(shown).toEqual([]);
  ed.reveal(2);
  expect(shown).toEqual([2]);
});

import { redo, undo } from "@codemirror/commands";
import { afterEach, expect, test } from "vitest";
import type { Files } from "../../core/backend";
import { isDirty } from "../../core/buffers";
import { Editors } from "../editors";

const open: Editors[] = [];
afterEach(() => {
  // detach first: a delayed blame lookup must not take a pane that is gone for the active one
  for (const ed of open.splice(0)) {
    // a split makes pane 2 too; removing its DOM does not destroy its EditorView
    const panes = (ed as unknown as { panes: Map<number, unknown> }).panes;
    for (const id of [...panes.keys()]) {
      ed.detach(id, true);
    }
  }
  document.body.replaceChildren();
});

function setup(orig: Record<string, string> = {}) {
  const created: string[] = [];
  const written: string[] = [];
  const files = {
    list: async () => [],
    readText: async (path: string) => {
      if (path.startsWith("new")) {
        throw new Error("no such file or directory");
      }
      return { content: orig[path] ?? `${path} orig\n`, mtime: 1000 };
    },
    create: async (path: string) => void created.push(path),
    writeText: async (path: string) => (written.push(path), 2000),
    gitHead: async () => ({ content: "", tracked: false }),
    gitIndex: async () => ({ content: "", staged: false }),
    gitBlame: async () => null,
  } as unknown as Files;
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  document.body.append(el);
  const ed = new Editors(files, "/ws", "", () => {});
  open.push(ed);
  ed.attach(1, el);
  const view = () =>
    (ed as unknown as { panes: Map<number, { view: import("@codemirror/view").EditorView }> }).panes.get(1)!.view;
  const diffShown = () => !!el.querySelector(".cm-deletedChunk");
  return { ed, view, diffShown, created, written };
}

test("undo reaches the files no pane shows, and a new file is not written to disk, only its folder made", async () => {
  const { ed, created } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await ed.agentWrite("b.ts", "agent b\n");
  await ed.agentWrite("new/x.ts", "agent new\n");
  expect(ed.agentReject()).toEqual([]);
  expect(["a.ts", "b.ts", "new/x.ts"].map((p) => ed.bufferText(p))).toEqual(["a.ts orig\n", "b.ts orig\n", ""]);
  expect(created).toEqual(["new"]);
  expect(ed.agentPending).toEqual([]);
});

test("undo leaves a file the user edited since, and says which", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  view().dispatch({ changes: { from: 0, insert: "mine\n" } });
  await ed.agentWrite("b.ts", "agent b\n");
  expect(ed.agentReject()).toEqual(["a.ts"]);
  expect(ed.bufferText("a.ts")).toBe("mine\nagent a\n");
  expect(ed.bufferText("b.ts")).toBe("b.ts orig\n");
  expect(ed.agentPending).toEqual(["a.ts"]);
});

test("a second write after the user's edit undoes only that write", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent one\n");
  view().dispatch({ changes: { from: 0, insert: "mine\n" } });
  await ed.agentWrite("a.ts", "agent two\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.bufferText("a.ts")).toBe("mine\nagent one\n");
});

test("a new file saved between two writes stays clean when the second is rejected", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("new/x.ts", "agent one\n");
  // the user empties the new file and saves it: it exists on disk now, empty
  view().dispatch({ changes: { from: 0, to: view().state.doc.length } });
  const b = ed.buffers.get("new/x.ts")!;
  b.mtime = 1;
  b.saved = b.state.doc;
  b.pendingCreate = false;
  await ed.agentWrite("new/x.ts", "agent two\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.bufferText("new/x.ts")).toBe("");
  expect(isDirty(ed.buffers.get("new/x.ts")!)).toBe(false);
});

test("an unsaved new file emptied between two writes stays pending when the second is rejected", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("new/empty.ts", "agent one\n");
  // the user empties the file but does not save: it still does not exist on disk
  view().dispatch({ changes: { from: 0, to: view().state.doc.length } });
  await ed.agentWrite("new/empty.ts", "agent two\n");
  expect(ed.agentReject()).toEqual([]);
  const b = ed.buffers.get("new/empty.ts")!;
  expect(b.state.doc.toString()).toBe("");
  expect(isDirty(b)).toBe(true);
});

test("an empty write to a new file waits for a save, and a reject drops it", async () => {
  const { ed, written } = setup();
  await ed.agentWrite("new/keep.ts", "");
  const b = ed.buffers.get("new/keep.ts")!;
  expect(b.state.doc.toString()).toBe("");
  // save-all (<Space>wa) writes the dirty buffers: the file does not exist yet, so it is one of them
  expect(isDirty(b)).toBe(true);
  await ed.buffers.save(b);
  expect(written).toEqual(["new/keep.ts"]);
  expect(isDirty(b)).toBe(false);

  await ed.agentWrite("new/gone.ts", "");
  expect(ed.agentReject()).toEqual([]);
  expect(isDirty(ed.buffers.get("new/gone.ts")!)).toBe(false);
});

test("a rejected write keeps an earlier accepted creation waiting for its save", async () => {
  const { ed } = setup();
  await ed.agentWrite("new/keep.ts", "");
  ed.agentAccept();
  expect(isDirty(ed.buffers.get("new/keep.ts")!)).toBe(true);

  // the second write did not create the file: rejecting it must not drop the accepted empty file
  await ed.agentWrite("new/keep.ts", "later\n");
  expect(ed.agentReject()).toEqual([]);
  const b = ed.buffers.get("new/keep.ts")!;
  expect(b.state.doc.toString()).toBe("");
  expect(isDirty(b)).toBe(true);
  expect(ed.agentPending).toEqual([]);
});

test("a reject after two writes to a new file restores the state before both", async () => {
  const { ed } = setup();
  await ed.agentWrite("new/two.ts", "one\n");
  await ed.agentWrite("new/two.ts", "two\n");
  expect(ed.agentReject()).toEqual([]);
  const b = ed.buffers.get("new/two.ts")!;
  expect(b.state.doc.toString()).toBe("");
  // the file never existed before the writes: nothing is waiting for a save
  expect(isDirty(b)).toBe(false);
});

test("a reject after the buffer was dropped reports nothing and forgets the file", async () => {
  const { ed } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  ed.buffers.drop("a.ts");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.agentPending).toEqual([]);
});

test("a redo of the user's own edit is not taken for the agent's text", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  view().dispatch({ changes: { from: 0, insert: "mine\n" } });
  undo(view());
  redo(view());
  expect(ed.bufferText("a.ts")).toBe("mine\nagent a\n");
  // the file changed since the agent wrote it: a reject must leave the user's line alone
  expect(ed.agentReject()).toEqual(["a.ts"]);
  expect(ed.bufferText("a.ts")).toBe("mine\nagent a\n");
  expect(ed.agentPending).toEqual(["a.ts"]);
});

test("a block rejected beside a second pane on the file still rejects", async () => {
  const { ed } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await splitPane(ed);
  // the second pane gets a copy of the decision: it must not count as a text the user typed
  click("reject");
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.agentPending).toEqual([]);
});

test("a block reject undone and redone beside a second pane still rejects", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await splitPane(ed);
  click("reject");
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
  undo(view());
  expect(ed.bufferText("a.ts")).toBe("agent a\n");
  redo(view());
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.agentPending).toEqual([]);
});

test("undo and redo of the user's edit beside a second pane keep it out of the agent's text", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await splitPane(ed);
  view().dispatch({ changes: { from: 0, insert: "mine\n" } });
  undo(view());
  redo(view());
  expect(ed.bufferText("a.ts")).toBe("mine\nagent a\n");
  expect(ed.agentReject()).toEqual(["a.ts"]);
  expect(ed.bufferText("a.ts")).toBe("mine\nagent a\n");
});

test("keep closes the diff of a file no pane shows", async () => {
  const { ed, diffShown } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await ed.agentWrite("b.ts", "agent b\n");
  ed.agentAccept();
  await ed.open("a.ts", 1);
  expect(diffShown()).toBe(false);
  expect(ed.bufferText("a.ts")).toBe("agent a\n");
});

// A second pane on the same buffer, as :vsplit makes one.
async function splitPane(ed: Editors, path = "a.ts") {
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  document.body.append(el);
  ed.attach(2, el);
  await ed.open(path, 2);
}

const click = (name: string) =>
  document.querySelector(`button[name="${name}"]`)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

test("after a block was undone by its button, undo for the file still works", async () => {
  const { ed } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  click("reject");
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.agentPending).toEqual([]);
});

test("a block undone by its button and then by the keyboard still undoes for the file", async () => {
  const { ed, view } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  click("reject");
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
  undo(view());
  expect(ed.bufferText("a.ts")).toBe("agent a\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.bufferText("a.ts")).toBe("a.ts orig\n");
});

test("a block kept beside the user's own edit stays kept after that edit is gone", async () => {
  const { ed, view } = setup({ "a.ts": "one\norig\nthree\n" });
  await ed.agentWrite("a.ts", "one\nagent\nthree\n");
  view().dispatch({ changes: { from: view().state.doc.length, insert: "mine\n" } });
  click("accept"); // the first button: the agent's line above the appended one
  const doc = view().state.doc;
  view().dispatch({ changes: { from: doc.length - 5, to: doc.length } });
  expect(ed.bufferText("a.ts")).toBe("one\nagent\nthree\n");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.bufferText("a.ts")).toBe("one\nagent\nthree\n");
});

test("a block kept by its button stays when the rest is undone", async () => {
  const { ed } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  click("accept");
  expect(ed.agentReject()).toEqual([]);
  expect(ed.bufferText("a.ts")).toBe("agent a\n");
});

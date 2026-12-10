import { undo } from "@codemirror/commands";
import { afterEach, expect, test } from "vitest";
import type { Files } from "../core/backend";
import { Editors } from "./editors";

afterEach(() => {
  document.body.replaceChildren();
});

function setup(orig: Record<string, string> = {}) {
  const created: string[] = [];
  const files = {
    list: async () => [],
    readText: async (path: string) => {
      if (path.startsWith("new")) {
        throw new Error("no such file or directory");
      }
      return { content: orig[path] ?? `${path} orig\n`, mtime: 1000 };
    },
    create: async (path: string) => void created.push(path),
    gitHead: async () => ({ content: "", tracked: false }),
    gitIndex: async () => ({ content: "", staged: false }),
  } as unknown as Files;
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  document.body.append(el);
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, el);
  const view = () =>
    (ed as unknown as { panes: Map<number, { view: import("@codemirror/view").EditorView }> }).panes.get(1)!.view;
  const diffShown = () => !!el.querySelector(".cm-deletedChunk");
  return { ed, view, diffShown, created };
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

test("keep closes the diff of a file no pane shows", async () => {
  const { ed, diffShown } = setup();
  await ed.agentWrite("a.ts", "agent a\n");
  await ed.agentWrite("b.ts", "agent b\n");
  ed.agentAccept();
  await ed.open("a.ts", 1);
  expect(diffShown()).toBe(false);
  expect(ed.bufferText("a.ts")).toBe("agent a\n");
});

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

import { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { loadSettings, setVim } from "../../core/settings";
import { Editors, type Status } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  loadSettings("");
  setVim(true);
});

// The blame that shows by itself when the cursor rests on a line: a line nobody committed has nothing to tell.
test("auto blame shows for a committed line and stays away from an uncommitted one", async () => {
  loadSettings('{"inlineBlame": true}');
  localStorage.clear();
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  el.style.cssText = "position:relative;width:500px;height:200px";
  document.body.append(el);
  let info = { hash: "a1b2c3d4", author: "Ada", time: 1, summary: "fix", committed: true };
  let asked = 0;
  const files = {
    list: async () => [],
    readText: async () => ({ content: "one\ntwo\nthree", mtime: 1 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ tracked: false, text: "" }),
    gitBlame: async () => {
      asked++;
      return info;
    },
  } as unknown as Files;
  let latestStatus: Status | undefined;
  const ed = new Editors(files, "/ws", "", (status) => {
    latestStatus = status;
  });
  ed.attach(1, el);
  try {
    await ed.open("a.txt", 1);
    const view = EditorView.findFromDOM(el)!;
    const lineTop = view.coordsAtPos(0)!.top;
    // off by default: not even asked
    loadSettings("");
    view.dispatch({ selection: { anchor: 5 } });
    await new Promise((r) => setTimeout(r, 600));
    expect(asked).toBe(0);
    loadSettings('{"inlineBlame": true}');
    ed.settingsChanged();
    await expect.poll(() => el.querySelector(".cm-blame")?.textContent).toContain("Ada");
    await expect.poll(() => latestStatus?.blame).toContain("Ada");
    expect(view.coordsAtPos(0)!.top).toBe(lineTop);

    info = { ...info, committed: false };
    const before = asked;
    view.dispatch({ selection: { anchor: 9 } });
    await expect.poll(() => asked).toBeGreaterThan(before);
    await expect.poll(() => latestStatus?.blame).toBeUndefined();
    expect(el.querySelector(".cm-blame")).toBeNull();
    expect(view.coordsAtPos(0)!.top).toBe(lineTop);
  } finally {
    ed.detach(1, true);
  }
});

test("editing the blamed line clears the stored statusline blame when automatic blame is off", async () => {
  loadSettings("");
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  el.style.cssText = "position:relative;width:500px;height:200px";
  document.body.append(el);
  const files = {
    list: async () => [],
    readText: async () => ({ content: "one\ntwo\nthree", mtime: 1 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ tracked: false, text: "" }),
  } as unknown as Files;
  let latestStatus: Status | undefined;
  const ed = new Editors(files, "/ws", "", (status) => {
    latestStatus = status;
  });
  ed.attach(1, el);
  try {
    await ed.open("a.txt", 1);
    const view = EditorView.findFromDOM(el)!;
    view.dispatch({ selection: { anchor: 1 } });
    ed.showBlame(view, "Ada, 1 day ago • a1b2 fix", 1);
    expect(latestStatus?.blame).toContain("Ada");
    view.dispatch({ changes: { from: 0, to: 3, insert: "one" } });
    expect(latestStatus?.blame).toBeUndefined();
    expect(el.querySelector(".cm-blame")).toBeNull();
  } finally {
    ed.detach(1, true);
  }
});

test("right-clicking the editor moves the caret and opens its context menu", async () => {
  loadSettings("");
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  el.style.cssText = "position:relative;width:500px;height:200px";
  document.body.append(el);
  const files = {
    list: async () => [],
    readText: async () => ({ content: "one\ntwo\nthree", mtime: 1 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ tracked: false, text: "" }),
  } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  const opened = vi.fn();
  ed.onEditorMenu = opened;
  ed.attach(1, el);
  try {
    await ed.open("a.txt", 1);
    const view = EditorView.findFromDOM(el)!;
    view.dispatch({ selection: { anchor: 0, head: 3 } });
    const rect = view.coordsAtPos(7)!;
    const point = { x: Math.round(rect.left + 1), y: Math.round((rect.top + rect.bottom) / 2) };
    const pos = view.posAtCoords(point)!;
    view.contentDOM.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y }),
    );

    expect(view.state.selection.main.head).toBe(pos);
    expect(opened).toHaveBeenCalledWith(point, view);
  } finally {
    ed.detach(1, true);
  }
});

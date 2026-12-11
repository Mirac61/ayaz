import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import type { Files } from "../core/backend";
import { Editors } from "./editors";
import "../theme/tokens.css";
import "../ui/ui.css";
import "./shell.css";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) {
    cleanup.pop()!();
  }
});

async function editor() {
  const pane = document.createElement("div");
  pane.className = "pane";
  pane.style.cssText = "position:relative;width:600px;height:300px";
  document.body.append(pane);
  const files = {
    list: async () => [],
    readText: async () => ({ content: "one line\ntwo line\nthree line\n", mtime: 1000 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ content: "", staged: false }),
  } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, pane);
  cleanup.push(() => {
    ed.detach(1, true);
    pane.remove();
  });
  await ed.open("a.ts", 1);
  return { ed, pane, view: EditorView.findFromDOM(pane)!, content: pane.querySelector<HTMLElement>(".cm-content")! };
}

const rightClick = (content: HTMLElement, at: { left: number; top: number }) =>
  content.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: at.left + 1, clientY: at.top + 1 }));

test("right click puts the cursor where it landed and opens the menu below the clicked line", async () => {
  const { ed, view, content } = await editor();
  const opened: { x: number; y: number; id: number }[] = [];
  ed.onEditorMenu = (at, id) => void opened.push({ ...at, id });

  view.dispatch({ selection: { anchor: 1 } });
  const target = view.state.doc.line(3).from + 2;
  const box = view.coordsAtPos(target)!;
  rightClick(content, box);

  expect(opened).toHaveLength(1);
  expect(opened[0].id).toBe(1);
  expect(opened[0].x).toBeGreaterThan(0);
  expect(Math.abs(view.state.selection.main.head - target)).toBeLessThanOrEqual(2);
  const lineBottom = view.documentTop + view.lineBlockAt(target).bottom;
  expect(Math.abs(opened[0].y - (lineBottom + 2))).toBeLessThan(1);
});

test("a right click that lands inside a selection keeps the selection, and the menu clears its line", async () => {
  const { ed, view, content } = await editor();
  const opened: { y: number }[] = [];
  ed.onEditorMenu = (at) => void opened.push(at);
  view.dispatch({ selection: { anchor: 0, head: 8 } });

  rightClick(content, view.coordsAtPos(4)!);

  expect(view.state.selection.main.from).toBe(0);
  expect(view.state.selection.main.to).toBe(8);
  // Below the selected line, so no strip of the selection is left over the menu's first row.
  const lineBottom = view.documentTop + view.lineBlockAt(4).bottom;
  expect(opened[0].y).toBeGreaterThanOrEqual(lineBottom);
});

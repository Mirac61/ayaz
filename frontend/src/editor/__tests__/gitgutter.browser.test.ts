import { afterEach, expect, test, vi } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { editorExtensions } from "../editor";
import { inlineBlame, showBlame } from "../blame";
import { diffWith, headEffects, hunkPatch, isDiffing, moveHunk, previewHunk, resetHunk, setHead, toggleDiff } from "../gitgutter";

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

const HEAD = "one\ntwo\nthree\nfour\n";
function mk() {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc: HEAD, extensions: editorExtensions() }) });
  view.dispatch({ effects: setHead.of(Text.of(HEAD.split("\n"))) });
  return view;
}
const signs = (v: EditorView, cls: string) => v.dom.querySelectorAll(`.cm-git .${cls}`).length;

test("the gutter follows typing", () => {
  const v = mk();
  expect(signs(v, "cm-git-mod") + signs(v, "cm-git-add")).toBe(0);
  v.dispatch({ changes: { from: v.state.doc.line(2).from, insert: "X" } });
  expect(signs(v, "cm-git-mod")).toBe(1);
  v.dispatch({ changes: { from: v.state.doc.line(4).to, insert: "\nfive" } });
  expect(signs(v, "cm-git-add")).toBe(1);
});

test("]c jumps between hunks, reset puts one back and undo brings it again", () => {
  const v = mk();
  v.dispatch({
    changes: [
      { from: v.state.doc.line(1).from, insert: "X" },
      { from: v.state.doc.line(3).from, insert: "Y" },
    ],
  });
  expect(moveHunk(v, 1)).toBe(true);
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
  expect(moveHunk(v, 1)).toBe(true); // wraps around
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(1);
  expect(previewHunk(v)).toBe(true);
  const rows = () => [...v.dom.querySelectorAll(".cm-git-preview > .del, .cm-git-preview > .add")].map((r) => r.textContent);
  expect(v.dom.querySelector(".cm-git-preview-head")?.textContent).toBe("Change 1 of 2");
  // old line number, new line number, text
  expect(rows()).toEqual(["1one", "1Xone"]);
  // the next button moves to the next change and shows it
  v.dom.querySelector<HTMLButtonElement>(".cm-git-preview button[name=down]")!.dispatchEvent(new MouseEvent("mousedown"));
  expect(v.dom.querySelector(".cm-git-preview-head")?.textContent).toBe("Change 2 of 2");
  expect(rows()).toEqual(["3three", "3Ythree"]);
  expect(runScopeHandlers(v, new KeyboardEvent("keydown", { key: "Escape" }), "editor")).toBe(true);
  expect(v.dom.querySelector(".cm-git-preview")).toBeNull();
  moveHunk(v, 1);
  expect(previewHunk(v)).toBe(true);
  expect(resetHunk(v)).toBe(true);
  expect(v.state.doc.line(1).text).toBe("one");
  expect(signs(v, "cm-git-mod")).toBe(1);
  undo(v);
  expect(v.state.doc.line(1).text).toBe("Xone");
});

test("no HEAD, no hunks", () => {
  const v = mk();
  v.dispatch({ effects: setHead.of(null), changes: { from: 0, insert: "X" } });
  expect(signs(v, "cm-git-mod")).toBe(0);
  expect(moveHunk(v, 1)).toBe(false);
  expect(resetHunk(v)).toBe(false);
});

test("<Space>gd shows HEAD's lines inline, follows a new HEAD, and turns off again", () => {
  const v = mk();
  v.dispatch({ changes: { from: v.state.doc.line(2).from, to: v.state.doc.line(2).to, insert: "TWO" } });
  expect(toggleDiff(v)).toBe(true);
  expect(isDiffing(v.state)).toBe(true);
  expect(v.dom.querySelector(".cm-deletedChunk")?.textContent).toContain("two");
  v.dispatch({ effects: headEffects(v.state, Text.of(["one", "TWO", "three", "four", ""])) }); // a commit
  expect(v.dom.querySelector(".cm-deletedChunk")).toBeNull();
  expect(toggleDiff(v)).toBe(true);
  expect(isDiffing(v.state)).toBe(false);
  v.dispatch({ effects: setHead.of(null) });
  expect(toggleDiff(v)).toBe(false); // nothing to compare with
});

test("<Space>fh: a diff against an older version stays when HEAD moves, <Space>gd closes it", () => {
  const v = mk();
  diffWith(v, Text.of(["one", "old two", "three", "four", ""]));
  expect(v.dom.querySelector(".cm-deletedChunk")?.textContent).toContain("old two");
  v.dispatch({ effects: headEffects(v.state, Text.of(["new head", ""])) }); // a commit
  expect(v.dom.querySelector(".cm-deletedChunk")?.textContent).toContain("old two");
  expect(toggleDiff(v)).toBe(true);
  expect(isDiffing(v.state)).toBe(false);
});

test("the blame text sits after the cursor line, moves nothing, and goes when the cursor or the text moves", () => {
  const el = document.createElement("div");
  document.body.append(el);
  const v = new EditorView({ parent: el, state: EditorState.create({ doc: "one\ntwo\nthree", extensions: [inlineBlame] }) });
  // in "two"
  v.dispatch({ selection: { anchor: 5 } });
  const lines = () => el.querySelectorAll(".cm-line").length;
  const threeTop = v.coordsAtPos(8)!.top;
  showBlame(v, "Ada, 3 days ago • a1b2c3d4 fix");
  expect(lines()).toBe(3);
  expect(v.coordsAtPos(8)!.top).toBe(threeTop);
  expect(el.querySelector(".cm-blame")?.closest(".cm-line")?.textContent).toBe("twoAda, 3 days ago • a1b2c3d4 fix");
  v.dispatch({ selection: { anchor: 0 } });
  expect(el.querySelector(".cm-blame")).toBeNull();
  showBlame(v, "again");
  v.dispatch({ changes: { from: 0, insert: "x" } });
  expect(el.querySelector(".cm-blame")).toBeNull();
  v.destroy();
  el.remove();
});

test("blame hides while text is selected", () => {
  const el = document.createElement("div");
  document.body.append(el);
  const v = new EditorView({ parent: el, state: EditorState.create({ doc: "one\ntwo", extensions: [inlineBlame] }) });
  v.dispatch({ selection: { anchor: 4, head: 6 } });
  showBlame(v, "Ada");
  expect(el.querySelector(".cm-blame")).toBeNull();
  v.destroy();
  el.remove();
});

// M61: what is staged is drawn dimmer, <Space>hs patches the index with the unstaged hunk, <Space>hu with a staged one.
test("staged changes are dimmed, and the hunk to stage or unstage is the one on the cursor line", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const head = Text.of("a\nb\nc\nd\n".split("\n")),
    index = Text.of("a\nB\nc\nd\n".split("\n"));
  // b → B is staged; d → D is only in the buffer.
  const v = new EditorView({ parent: el, state: EditorState.create({ doc: "a\nB\nc\nD\n", extensions: [editorExtensions()] }) });
  v.dispatch({ effects: headEffects(v.state, head, index) });
  const marks = () =>
    [...el.querySelectorAll(".cm-git .cm-gutterElement")]
      .map((m) => m.className.replace("cm-gutterElement ", "").trim())
      .filter((m) => m.includes("cm-git-"))
      .sort();
  await expect.poll(marks).toEqual(["cm-git-mod", "cm-git-mod cm-git-staged"]);

  v.dispatch({ selection: { anchor: v.state.doc.line(2).from } });
  expect(hunkPatch(v, false)).toBeNull(); // line 2 matches the index: nothing to stage
  expect(hunkPatch(v, true)).toBe("@@ -2 +2 @@\n-b\n+B\n"); // reverse-applied by git: the index's B goes back to b
  v.dispatch({ selection: { anchor: v.state.doc.line(4).from } });
  expect(hunkPatch(v, false)).toBe("@@ -4 +4 @@\n-d\n+D\n");
  expect(hunkPatch(v, true)).toBeNull(); // line 4 isn't staged
  v.dispatch({ selection: { anchor: v.state.doc.line(3).from } });
  expect(hunkPatch(v, false)).toBeNull();
  expect(hunkPatch(v, true)).toBeNull();

  // A line added above shifts the buffer against the index: the staged hunk is still found.
  v.dispatch({ changes: { from: 0, insert: "new\n" } });
  v.dispatch({ selection: { anchor: v.state.doc.line(3).from } }); // on "B"
  expect(hunkPatch(v, true)).toBe("@@ -2 +2 @@\n-b\n+B\n");
  v.destroy();
  el.remove();
});

// A changed line's sign: padded top and bottom in Markdown (a stroke with gaps), flush in code.
async function modSign(path: string) {
  const el = document.createElement("div");
  el.style.height = "300px";
  document.body.append(el);
  const { createState } = await import("../editor");
  view = new EditorView({ parent: el, state: await createState(path, HEAD) });
  view.dispatch({ effects: setHead.of(Text.of(HEAD.split("\n"))) });
  view.dispatch({ changes: { from: view.state.doc.line(2).from, insert: "X" } });
  const sign = view.dom.querySelector<HTMLElement>(".cm-git .cm-git-mod")!;
  return { sign, style: getComputedStyle(sign), line: view.lineBlockAt(view.state.doc.line(2).from) };
}

test("in Markdown a change is a stroke with a gap above and below, in code it is not", async () => {
  const md = await modSign("note.md");
  expect(md.style.paddingTop).toBe("3px");
  expect(md.style.paddingBottom).toBe("3px");
  expect(md.style.backgroundClip).toBe("content-box");
  // the gutter element, which takes the click, still covers the whole line
  expect(md.sign.getBoundingClientRect().height).toBeCloseTo(md.line.height, 0);
  view!.destroy();
  const ts = await modSign("a.ts");
  expect(ts.style.paddingTop).toBe("0px");
  expect(ts.style.paddingBottom).toBe("0px");
  expect(ts.style.backgroundClip).not.toBe("content-box");
});

test("a wrapped Markdown line gets a taller stroke with the same gaps, and hunk preview still opens", async () => {
  const el = document.createElement("div");
  el.style.cssText = "height:300px;width:220px";
  document.body.append(el);
  const { createState } = await import("../editor");
  view = new EditorView({ parent: el, state: await createState("note.md", HEAD) });
  view.dispatch({ effects: setHead.of(Text.of(HEAD.split("\n"))) });
  const single = view.lineBlockAt(view.state.doc.line(2).from).height;
  view.dispatch({
    changes: { from: view.state.doc.line(2).from, to: view.state.doc.line(2).to, insert: "word ".repeat(30) },
    selection: { anchor: view.state.doc.line(2).from },
  });
  const sign = view.dom.querySelector<HTMLElement>(".cm-git .cm-git-mod")!;
  // The editor measures after the dispatch; on a loaded runner this still reads the old height.
  await vi.waitFor(() => expect(view!.lineBlockAt(view!.state.doc.line(2).from).height).toBeGreaterThan(single * 1.5));
  const wrapped = view.lineBlockAt(view.state.doc.line(2).from).height;
  // the gutter is re-laid out in a later measure pass
  await vi.waitFor(() => expect(sign.getBoundingClientRect().height).toBeCloseTo(wrapped, 0));
  expect(previewHunk(view)).toBe(true);
  expect(view.dom.querySelector(".cm-git-preview .del")?.textContent).toContain("two");
});

test("the preview's next button leaves a deletion", () => {
  const v = mk();
  const two = v.state.doc.line(2);
  v.dispatch({ changes: { from: two.from, to: two.to + 1 } });
  v.dispatch({ changes: { from: v.state.doc.line(3).from, insert: "Y" } });
  // line 1 carries the deletion's sign
  v.dispatch({ selection: { anchor: 0 } });
  expect(previewHunk(v)).toBe(true);
  v.dom.querySelector<HTMLButtonElement>(".cm-git-preview button[name=down]")!.click();
  expect(v.dom.querySelector(".cm-git-preview-head")?.textContent).toBe("Change 2 of 2");
});

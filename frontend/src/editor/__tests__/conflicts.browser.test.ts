import { afterEach, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { editorExtensions } from "../editor";
import { moveConflict, resolveAll, resolveConflict } from "../conflicts";

let view: EditorView | null = null;
afterEach(() => {
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
});

const SRC = [
  "top",
  "<<<<<<< HEAD",
  "ours",
  "=======",
  "theirs",
  ">>>>>>> feature",
  "mid",
  "<<<<<<< HEAD",
  "x",
  "=======",
  "y",
  ">>>>>>> f",
  "end",
].join("\n");

function mount(doc = SRC) {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc, extensions: [editorExtensions()] }) });
  return el;
}
const cursorAt = (v: EditorView, line: number) => v.dispatch({ selection: { anchor: v.state.doc.line(line).from } });

test("the blocks are coloured: ours, theirs and their marker lines", () => {
  const el = mount();
  const text = (cls: string) => [...el.querySelectorAll(cls)].map((l) => l.textContent);
  expect(text(".cm-conflict-ours")).toEqual(["ours", "x"]);
  expect(text(".cm-conflict-theirs")).toEqual(["theirs", "y"]);
  expect(text(".cm-conflict-marker").length).toBe(6);
});

test("colours follow edits: typing a marker makes a conflict, taking a side removes it", () => {
  const el = mount("a\nb\n");
  expect(el.querySelector(".cm-conflict-marker")).toBeNull();
  view!.dispatch({ changes: { from: 0, insert: "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> t\n" } });
  expect(el.querySelectorAll(".cm-conflict-marker").length).toBe(3);
  cursorAt(view!, 2);
  expect(resolveConflict(view!, "theirs")).toBe(true);
  expect(view!.state.doc.toString()).toBe("theirs\na\nb\n");
  expect(el.querySelector(".cm-conflict-marker")).toBeNull();
});

test("ours, theirs and both replace the block under the cursor, and only that one", () => {
  mount();
  cursorAt(view!, 3); // in "ours" of the first block
  resolveConflict(view!, "ours");
  const second = ["<<<<<<< HEAD", "x", "=======", "y", ">>>>>>> f"];
  expect(view!.state.doc.toString()).toBe(["top", "ours", "mid", ...second, "end"].join("\n"));
  expect(view!.state.doc.lineAt(view!.state.selection.main.head).text).toBe("ours"); // the cursor stays at the result
  cursorAt(view!, 5); // on "x"
  resolveConflict(view!, "both");
  expect(view!.state.doc.toString()).toBe(["top", "ours", "mid", "x", "y", "end"].join("\n"));
  expect(resolveConflict(view!, "ours")).toBe(false); // none left under the cursor
});

test("]x and [x jump between conflicts and wrap around; none gives false", () => {
  mount();
  const line = () => view!.state.doc.lineAt(view!.state.selection.main.head).number;
  moveConflict(view!, 1);
  expect(line()).toBe(2);
  moveConflict(view!, 1);
  expect(line()).toBe(8);
  moveConflict(view!, 1);
  expect(line()).toBe(2); // wrapped
  moveConflict(view!, -1);
  expect(line()).toBe(8);
  view!.destroy();
  mount("clean\nfile\n");
  expect(moveConflict(view!, 1)).toBe(false);
});

test("each block has Accept ours, theirs and both buttons; a click resolves that block only", () => {
  const el = mount();
  const rows = el.querySelectorAll(".cm-conflict-actions");
  expect(rows).toHaveLength(2);
  // the whole-file buttons are on the first block only
  expect(rows[1].querySelectorAll("button")).toHaveLength(3);
  expect([...rows[0].querySelectorAll("button")].map((b) => b.textContent)).toEqual([
    "Accept ours",
    "Accept theirs",
    "Accept both",
    "Accept all ours",
    "Accept all theirs",
  ]);
  // the second block, theirs: the first stays
  (rows[1].querySelectorAll("button")[1] as HTMLElement).click();
  expect(view!.state.doc.toString()).toBe(
    ["top", "<<<<<<< HEAD", "ours", "=======", "theirs", ">>>>>>> feature", "mid", "y", "end"].join("\n"),
  );
  expect(el.querySelectorAll(".cm-conflict-actions")).toHaveLength(1);
  // the first block, both
  (el.querySelectorAll(".cm-conflict-actions button")[2] as HTMLElement).click();
  expect(view!.state.doc.toString()).toBe(["top", "ours", "theirs", "mid", "y", "end"].join("\n"));
  expect(el.querySelectorAll(".cm-conflict-actions")).toHaveLength(0);
});

test("a read-only editor does not resolve from the buttons", () => {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: SRC, extensions: [editorExtensions(), EditorState.readOnly.of(true)] }),
  });
  (el.querySelector(".cm-conflict-action") as HTMLElement).click();
  expect(view.state.doc.toString()).toBe(SRC);
});

test("resolving the upper block first leaves the lower block's buttons working on the lower block", () => {
  const el = mount();
  // the first block, ours: the second block moves up by three lines and keeps its widget
  (el.querySelectorAll(".cm-conflict-actions")[0].querySelectorAll("button")[0] as HTMLElement).click();
  expect(view!.state.doc.toString()).toBe(
    ["top", "ours", "mid", "<<<<<<< HEAD", "x", "=======", "y", ">>>>>>> f", "end"].join("\n"),
  );
  (el.querySelectorAll(".cm-conflict-actions")[0].querySelectorAll("button")[1] as HTMLElement).click();
  expect(view!.state.doc.toString()).toBe(["top", "ours", "mid", "y", "end"].join("\n"));
});

test("a click is one undo step", () => {
  const el = mount();
  (el.querySelectorAll(".cm-conflict-actions")[1].querySelectorAll("button")[0] as HTMLElement).click();
  expect(view!.state.doc.toString()).not.toBe(SRC);
  undo(view!);
  expect(view!.state.doc.toString()).toBe(SRC);
});

test("Accept all theirs resolves every block in one undo step; the all-buttons go when one block is left", () => {
  const el = mount();
  const all = [...el.querySelectorAll(".cm-conflict-actions button")].find(
    (b) => b.textContent === "Accept all theirs",
  ) as HTMLElement;
  all.click();
  expect(view!.state.doc.toString()).toBe(["top", "theirs", "mid", "y", "end"].join("\n"));
  undo(view!);
  expect(view!.state.doc.toString()).toBe(SRC);
  // with one block left there is nothing "all" about it
  (el.querySelectorAll(".cm-conflict-actions")[0].querySelectorAll("button")[0] as HTMLElement).click();
  expect(el.querySelectorAll(".cm-conflict-actions")).toHaveLength(1);
  expect(el.querySelectorAll(".cm-conflict-actions button")).toHaveLength(3);
});

test("Accept all ours takes ours everywhere", () => {
  const el = mount();
  (
    [...el.querySelectorAll(".cm-conflict-actions button")].find((b) => b.textContent === "Accept all ours") as HTMLElement
  ).click();
  expect(view!.state.doc.toString()).toBe(["top", "ours", "mid", "x", "end"].join("\n"));
});

test("a read-only editor does not resolve the whole file either", () => {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc: SRC, extensions: [EditorState.readOnly.of(true)] }) });
  expect(resolveAll(view, "ours")).toBe(false);
  expect(view.state.doc.toString()).toBe(SRC);
});

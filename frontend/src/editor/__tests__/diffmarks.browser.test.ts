import { afterEach, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { editorExtensions } from "../editor";
import { diffMarks, followLine, lineMap, syncMarks, topBlock } from "../diffmarks";

const views: EditorView[] = [];
afterEach(() => {
  views.splice(0).forEach((v) => v.destroy());
});
const mk = (doc: string, height = "120px") => {
  const el = document.createElement("div");
  el.style.height = height;
  document.body.append(el);
  const v = new EditorView({ parent: el, state: EditorState.create({ doc, extensions: editorExtensions() }) });
  v.dom.style.height = height;
  views.push(v);
  return v;
};
const marked = (v: EditorView, cls: string) =>
  [...v.dom.querySelectorAll(".cm-line")].flatMap((l, i) => (l.classList.contains(cls) ? [i + 1] : []));

const scrollToLine = (v: EditorView, n: number) => {
  v.scrollDOM.scrollTop += v.documentTop + v.lineBlockAt(v.state.doc.line(n).from).top - v.scrollDOM.getBoundingClientRect().top;
};

const A = "a\nb\nc\nd\ne\nf\ng\nh\ni";
const B = "a\nB\nc\nd\nNEW\ne\nf\ng\ni";

test("A gets red lines, B green for added and blue for changed", () => {
  const a = mk(A),
    b = mk(B);
  const m = diffMarks(a.state.doc, b.state.doc);
  a.dispatch({ effects: m.a });
  b.dispatch({ effects: m.b });
  expect(marked(a, "cm-diff-del")).toEqual([2, 8]);
  expect(marked(b, "cm-diff-mod")).toEqual([2]);
  expect(marked(b, "cm-diff-add")).toEqual([5]);
});

test("equal texts carry no marks", () => {
  const a = mk(A),
    b = mk(A);
  const m = diffMarks(a.state.doc, b.state.doc);
  a.dispatch({ effects: m.a });
  b.dispatch({ effects: m.b });
  expect(a.dom.querySelectorAll(".cm-diff-del, .cm-diff-add, .cm-diff-mod").length).toBe(0);
});

test("scrolling B shows the same text at the top of A, not the same pixel row", async () => {
  const { a, b, map } = fixture();
  scrollToLine(b, 50);
  await frames();
  const lead = topOf(b);
  expect(lead.number).toBeGreaterThan(30); // well below the inserted block
  followLine(b, a, map.b);
  await frames();
  await frames();
  expect(topOf(a).text).toBe(lead.text);
});

const fixture = () => {
  const head = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  const file = [...head.slice(0, 3), ...Array.from({ length: 20 }, (_, i) => `new ${i}`), ...head.slice(3)];
  const a = mk(head.join("\n")),
    b = mk(file.join("\n"));
  return { a, b, map: lineMap(diffMarks(a.state.doc, b.state.doc).chunks, a.state.doc, b.state.doc) };
};
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const topOf = (v: EditorView) => v.state.doc.lineAt(topBlock(v).from);

test("inside an inserted block the follower stands on the line before it", async () => {
  const { a, b, map } = fixture();
  scrollToLine(b, 10);
  await frames();
  followLine(b, a, map.b);
  await frames();
  await frames();
  expect(topOf(a).text).toBe("line 3");
});

test("the other direction: A leads, B shows the same text", async () => {
  const { a, b, map } = fixture();
  scrollToLine(a, 30);
  await frames();
  const lead = topOf(a);
  expect(lead.number).toBeGreaterThan(20);
  followLine(a, b, map.a);
  await frames();
  await frames();
  expect(topOf(b).text).toBe(lead.text);
});

test("marks go when the pair is gone, also from a view whose state kept them", () => {
  const a = mk(A),
    b = mk(B);
  syncMarks([[a, b]], [a, b]);
  expect(marked(b, "cm-diff-mod")).toEqual([2]);
  syncMarks([], [a, b]);
  expect(a.dom.querySelectorAll(".cm-diff-del, .cm-diff-add, .cm-diff-mod").length).toBe(0);
  expect(b.dom.querySelectorAll(".cm-diff-del, .cm-diff-add, .cm-diff-mod").length).toBe(0);
});

test("a pane that takes over a state with marks loses them at the next sync", () => {
  const a = mk(A),
    b = mk(B),
    c = mk(B);
  syncMarks([[a, b]], [a, b]);
  c.setState(b.state);
  expect(c.dom.querySelectorAll(".cm-diff-mod").length).toBe(1);
  syncMarks([], [c]);
  expect(c.dom.querySelectorAll(".cm-diff-del, .cm-diff-add, .cm-diff-mod").length).toBe(0);
});

test("a far jump into lines that were never drawn still lands on the same text", async () => {
  const head = Array.from({ length: 3000 }, (_, i) => `line ${i + 1}`);
  const file = [...head.slice(0, 3), ...Array.from({ length: 20 }, (_, i) => `new ${i}`), ...head.slice(3)];
  const a = mk(head.join("\n")),
    b = mk(file.join("\n"));
  const map = lineMap(diffMarks(a.state.doc, b.state.doc).chunks, a.state.doc, b.state.doc);
  scrollToLine(b, 2500);
  await frames();
  await frames();
  const lead = topOf(b);
  followLine(b, a, map.b);
  await frames();
  await frames();
  expect(topOf(a).text).toBe(lead.text);
});

test("the follower keeps the horizontal scroll it has", async () => {
  const long = "x".repeat(400);
  const a = mk(`${long}\n${long}\n${long}`),
    b = mk(`${long}\n${long}\n${long}`);
  a.scrollDOM.scrollLeft = 300;
  followLine(b, a, [1, 2, 3]);
  await frames();
  await frames();
  expect(a.scrollDOM.scrollLeft).toBe(300);
});

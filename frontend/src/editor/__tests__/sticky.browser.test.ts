import { afterEach, expect, test } from "vitest";
import { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Vim, getCM } from "@replit/codemirror-vim";
import { go } from "@codemirror/lang-go";
import { editorExtensions, vimExtensions } from "../editor";
import { installVim } from "../vim/setup";

let view: EditorView | null = null;
afterEach(() => {
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
});

// A method with 60 lines, then another one: scrolling into the first shows its signature on top.
const body = (n: number) => Array.from({ length: n }, (_, i) => `\tuse(${i})`).join("\n");
const head = "package p\n\ntype T struct{}\n\nfunc (t T) long(a int) int {\n";
const SRC = `${head}${body(60)}\n\treturn 1\n}\n\nfunc (t T) next() {\n${body(40)}\n}\n`;

function mount() {
  const el = document.createElement("div");
  el.style.cssText = "height:240px;width:600px";
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc: SRC, extensions: [editorExtensions(), go()] }) });
  return el;
}

const rows = (el: HTMLElement) => [...el.querySelectorAll(".cm-sticky-row")].map((r) => r.textContent);
const scrollTo = (v: EditorView, line: number) => {
  v.scrollDOM.scrollTop = v.lineBlockAt(v.state.doc.line(line).from).top;
};

test("sticky scroll shows the function whose start scrolled away, and follows into the next one", async () => {
  const el = mount();
  expect(rows(el)).toEqual([]);
  scrollTo(view!, 30);
  await expect.poll(() => rows(el)).toEqual(["func (t T) long(a int) int"]);
  scrollTo(view!, 90); // inside next()
  await expect.poll(() => rows(el)).toEqual(["func (t T) next()"]);
  scrollTo(view!, 1);
  await expect.poll(() => rows(el)).toEqual([]);
});

test("the pinned line is colored like the code", async () => {
  const el = mount();
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  const row = el.querySelector<HTMLElement>(".cm-sticky-row")!;
  const keyword = [...row.querySelectorAll("span")].find((s) => s.textContent === "func")!;
  expect(getComputedStyle(keyword).color).not.toBe(getComputedStyle(row).color);
});

test("a click on a row jumps to the function", async () => {
  const el = mount();
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  el.querySelector(".cm-sticky-row")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(view!.state.doc.lineAt(view!.state.selection.main.head).text).toBe("func (t T) long(a int) int {");
});

test("sticky rows stay within the fixed chrome height at a large editor font", async () => {
  const el = mount();
  el.style.setProperty("--editor-font-size", "48px");
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  const row = el.querySelector<HTMLElement>(".cm-sticky-row")!;
  const style = getComputedStyle(row);
  expect(style.height).toBe("26px");
  expect(style.lineHeight).toBe("26px");
  expect(style.fontSize).not.toBe("48px");
});

test("pinned rows lie over the code instead of pushing it down", async () => {
  const el = mount();
  const top = () => view!.scrollDOM.getBoundingClientRect().top;
  const before = top();
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  expect(top()).toBe(before);
});

test("a line scrolled into view lands below the pinned rows", async () => {
  const el = mount();
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  const at = view!.state.doc.line(20).from;
  view!.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at) });
  const under = () => el.querySelector(".cm-sticky")!.getBoundingClientRect().bottom;
  await expect.poll(() => view!.coordsAtPos(at)!.top).toBeGreaterThanOrEqual(under() - 1);
});

test("the pinned rows hide the code under them, also with a see-through theme, without clipping the scroller", async () => {
  const el = mount();
  el.style.setProperty("--bg-1", "color-mix(in srgb, #202020 60%, transparent)");
  scrollTo(view!, 30);
  await expect.poll(() => rows(el).length).toBe(1);
  // a clip-path on the scroller changed how the glass window looked while scrolling
  expect(getComputedStyle(view!.scrollDOM).clipPath).toBe("none");
  const bg = getComputedStyle(el.querySelector(".cm-sticky")!).backgroundColor;
  expect(bg).not.toMatch(/transparent|\/|rgba/);
});

// Out of the document there is no font size to read, so the row height must not become NaN.
test("an editor outside the document renders without errors", async () => {
  view = new EditorView({ state: EditorState.create({ doc: SRC, extensions: [editorExtensions(), go()] }) });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  expect(view.dom.querySelector(".cm-sticky-row")).toBeNull();
});

test("a jump up from a spot with no rows keeps the cursor below the new ones", async () => {
  const el = mount();
  const vars = Array.from({ length: 40 }, (_, i) => `var v${i} = ${i}`).join("\n");
  view!.dispatch({ changes: { from: view!.state.doc.length, insert: vars } });
  view!.scrollDOM.scrollTop = view!.scrollDOM.scrollHeight;
  await expect.poll(() => rows(el).length).toBe(0);
  const at = view!.state.doc.line(30).from;
  view!.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  await expect.poll(() => rows(el).length).toBe(1);
  const under = () => el.querySelector(".cm-sticky")!.getBoundingClientRect().bottom;
  await expect.poll(() => view!.coordsAtPos(at)!.top).toBeGreaterThanOrEqual(under() - 1);
});

test("zt and z<CR> put the cursor line below the pinned rows", async () => {
  installVim(
    () => {},
    [],
    () => {},
  );
  const el = mount();
  view!.dispatch({ effects: StateEffect.appendConfig.of(vimExtensions(true)) });
  const under = () => el.querySelector(".cm-sticky")!.getBoundingClientRect().bottom;
  const at = view!.state.doc.line(30).from;
  for (const key of ["t", "<CR>"]) {
    view!.scrollDOM.scrollTop = 0;
    await expect.poll(() => rows(el).length).toBe(0);
    view!.dispatch({ selection: { anchor: at } });
    // let that selection be drawn first, or its own check would cover for the key
    await new Promise((done) => setTimeout(done, 100));
    Vim.handleKey(getCM(view!)!, "z", "user");
    Vim.handleKey(getCM(view!)!, key, "user");
    await expect.poll(() => rows(el).length).toBe(1);
    await expect.poll(() => view!.coordsAtPos(view!.state.selection.main.head)!.top).toBeGreaterThanOrEqual(under() - 1);
    // and it did scroll to the top, not just somewhere into view
    expect(view!.coordsAtPos(at)!.top).toBeLessThan(under() + 30);
  }
});

test("<C-e> and <C-y> scroll a line each time and keep the cursor below the pinned rows", async () => {
  installVim(
    () => {},
    [],
    () => {},
  );
  const el = mount();
  view!.dispatch({ effects: StateEffect.appendConfig.of(vimExtensions(true)) });
  const scroller = view!.scrollDOM;
  const pause = () => new Promise((done) => setTimeout(done, 50));
  for (const [key, from, cursor, sign] of [
    ["<C-e>", 1, 2, 1],
    ["<C-y>", 30, 37, -1],
  ] as const) {
    scrollTo(view!, from);
    view!.dispatch({ selection: { anchor: view!.state.doc.line(cursor).from } });
    await pause();
    const start = scroller.scrollTop;
    for (let i = 0; i < 12; i++) {
      Vim.handleKey(getCM(view!)!, key, "user");
      await pause();
      const under = el.querySelector(".cm-sticky")!.getBoundingClientRect().bottom;
      expect(view!.coordsAtPos(view!.state.selection.main.head)!.top).toBeGreaterThanOrEqual(under - 1);
    }
    expect((scroller.scrollTop - start) * sign).toBeGreaterThan(11 * view!.defaultLineHeight);
  }
});

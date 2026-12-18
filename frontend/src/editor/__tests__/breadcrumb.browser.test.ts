import { afterEach, expect, test } from "vitest";
import { EditorView } from "@codemirror/view";
import { loadSettings } from "../../core/settings";
import { createState, settingsEffects } from "../editor";

let view: EditorView | null = null;
afterEach(() => {
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
  loadSettings("");
});

const SRC = "class A {\n  m() {\n    return 1;\n  }\n  n() {\n    return 2;\n  }\n}\n";

async function mount(path: string) {
  const el = document.createElement("div");
  el.style.cssText = "height:240px;width:600px";
  document.body.append(el);
  view = new EditorView({ parent: el, state: await createState(path, SRC) });
  return el;
}

const panel = (el: HTMLElement) => el.querySelector<HTMLElement>(".cm-breadcrumb")!;
const crumbs = (el: HTMLElement) =>
  [...panel(el).querySelectorAll(".cm-breadcrumb-path, .cm-breadcrumb-scope")].map((c) => c.textContent);
const hidden = (el: HTMLElement) => getComputedStyle(panel(el)).display === "none";
const moveTo = (v: EditorView, needle: string) => v.dispatch({ selection: { anchor: SRC.indexOf(needle) } });

test("the panel shows the path and the scopes around the cursor, and follows it", async () => {
  const el = await mount("src/a.ts");
  moveTo(view!, "return 1");
  expect(crumbs(el)).toEqual(["src", "a.ts", "A", "m"]);
  moveTo(view!, "return 2");
  expect(crumbs(el)).toEqual(["src", "a.ts", "A", "n"]);
  // after the class: no scope, only the path
  view!.dispatch({ selection: { anchor: SRC.length } });
  expect(crumbs(el)).toEqual(["src", "a.ts"]);
});

test("a click on a scope puts the cursor at its start", async () => {
  const el = await mount("src/a.ts");
  moveTo(view!, "return 2");
  const scopeN = [...panel(el).querySelectorAll(".cm-breadcrumb-scope")].find((c) => c.textContent === "n")!;
  scopeN.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(view!.state.selection.main.head).toBe(SRC.indexOf("n() {"));

  const scopeA = [...panel(el).querySelectorAll(".cm-breadcrumb-scope")].find((c) => c.textContent === "A")!;
  scopeA.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(view!.state.selection.main.head).toBe(SRC.indexOf("class A"));

  // the path is only text
  panel(el)
    .querySelector(".cm-breadcrumb-path")!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(view!.state.selection.main.head).toBe(SRC.indexOf("class A"));
});

test("it is hidden for a virtual buffer and when settings.json turns it off, and comes back", async () => {
  const virtual = await mount("head://src/a.ts");
  expect(hidden(virtual)).toBe(true);
  view!.destroy();
  virtual.remove();

  const el = await mount("src/a.ts");
  expect(hidden(el)).toBe(false);
  loadSettings('{"breadcrumb": false}');
  view!.dispatch({ effects: settingsEffects("src/a.ts") });
  expect(hidden(el)).toBe(true);
  loadSettings("{}");
  view!.dispatch({ effects: settingsEffects("src/a.ts") });
  expect(hidden(el)).toBe(false);
});

test("it stands above the sticky scroll panel", async () => {
  const el = await mount("src/a.ts");
  const sticky = el.querySelector(".cm-sticky")!;
  expect(panel(el).compareDocumentPosition(sticky) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("more than three scopes: only the innermost three and the filename with an ellipsis", async () => {
  const deepSrc =
    "function a() {\n  function b() {\n    function c() {\n      function d() {\n        return 1;\n      }\n    }\n  }\n}\n";
  const el = document.createElement("div");
  el.style.cssText = "height:240px;width:600px";
  document.body.append(el);
  view = new EditorView({ parent: el, state: await createState("src/nested/deep.ts", deepSrc) });
  view.dispatch({ selection: { anchor: deepSrc.indexOf("return 1") } });
  expect(crumbs(el)).toEqual(["…", "deep.ts", "b", "c", "d"]);
});

test("every path part is a link that asks to reveal its folder", async () => {
  loadSettings("");
  const el = await mount("src/shell/a.ts");
  const got: string[] = [];
  const on = (e: Event) => got.push((e as CustomEvent).detail.path);
  document.addEventListener("ayaz:reveal", on);
  const links = [...panel(el).querySelectorAll<HTMLElement>(".cm-breadcrumb-link")];
  links.forEach((l) => l.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })));
  document.removeEventListener("ayaz:reveal", on);
  expect(got).toEqual(["src", "src/shell", "src/shell/a.ts"]);
});

test("external paths are not workspace reveal links, but their scopes still jump", async () => {
  loadSettings("");
  const el = await mount("/src/a.ts");
  moveTo(view!, "return 2");
  const got: string[] = [];
  const on = (e: Event) => got.push((e as CustomEvent).detail.path);
  document.addEventListener("ayaz:reveal", on);
  const paths = [...panel(el).querySelectorAll<HTMLElement>(".cm-breadcrumb-path")];
  expect(panel(el).querySelector(".cm-breadcrumb-link")).toBeNull();
  paths.forEach((p) => {
    expect(p.getAttribute("role")).toBeNull();
    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  document.removeEventListener("ayaz:reveal", on);
  expect(got).toEqual([]);

  const scopeN = [...panel(el).querySelectorAll<HTMLElement>(".cm-breadcrumb-scope")].find((c) => c.textContent === "n")!;
  scopeN.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(view!.state.selection.main.head).toBe(SRC.indexOf("n() {"));
});

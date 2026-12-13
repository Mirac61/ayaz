import { afterEach, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { runGutter } from "../rungutter";

let view: EditorView | null = null;
afterEach(() => {
  view?.dom.parentElement?.remove();
  view?.destroy();
  view = null;
});

function mount(path: string, doc: string, run: (cmd: string) => void) {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc, extensions: [runGutter(path, run)] }) });
  return el;
}

test("an arrow per Makefile target; a click on it runs that target", async () => {
  const ran: string[] = [];
  const el = mount("Makefile", "build:\n\tgo build\ntest:\n", (c) => ran.push(c));
  // CodeMirror lays the gutter out after the first measure
  await new Promise((r) => setTimeout(r, 50));
  const arrows = [...el.querySelectorAll<HTMLElement>(".cm-run")];
  expect(arrows).toHaveLength(2);
  const r = arrows[1].getBoundingClientRect();
  arrows[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: r.x + 1, clientY: r.y + r.height / 2 }));
  expect(ran).toEqual(["make -f Makefile test"]);
});

test("other files get no gutter", () => {
  const el = mount("main.go", "build:\n", () => {});
  expect(el.querySelector(".cm-rungutter")).toBeNull();
});

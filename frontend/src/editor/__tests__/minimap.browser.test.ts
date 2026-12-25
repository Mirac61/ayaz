import { afterEach, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { loadSettings } from "../../core/settings";
import { minimap, rows } from "../minimap";

afterEach(() => loadSettings(""));

test("a long file is squeezed into the map's height", () => {
  const map = rows(100_000, 400);
  expect(map.count).toBe(200);
  expect(map.lineAt(0)).toBe(1);
  expect(map.lineAt(199)).toBeLessThanOrEqual(100_000);
  expect(rows(10, 400).count).toBe(10);
});

test("off by default; on, it covers no text and a click jumps", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:600px;height:200px";
  const make = () =>
    new EditorView({
      parent: host,
      state: EditorState.create({
        doc: Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n"),
        extensions: [minimap, EditorView.theme({ "&": { height: "200px" } })],
      }),
    });
  const off = make();
  await expect.poll(() => off.dom.querySelector<HTMLElement>(".cm-minimap")!.style.display).toBe("none");
  off.destroy();
  loadSettings('{ "minimap": true }');
  const view = make();
  const map = view.dom.querySelector<HTMLElement>(".cm-minimap")!;
  await expect.poll(() => view.dom.classList.contains("cm-has-minimap")).toBe(true);
  expect(view.scrollDOM.getBoundingClientRect().right).toBeLessThanOrEqual(map.getBoundingClientRect().left + 1);
  const r = map.getBoundingClientRect();
  map.setPointerCapture = () => {};
  map.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: r.left + 10, clientY: r.bottom - 4 }));
  await expect.poll(() => view.scrollDOM.scrollTop).toBeGreaterThan(1000);
  view.destroy();
  host.remove();
});

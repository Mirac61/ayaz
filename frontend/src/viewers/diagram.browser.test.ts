import { afterEach, expect, test, vi } from "vitest";
import { mountDiagram } from "./diagram";
import { viewerFor } from "../core/viewers";
// The tool row takes its 36 px from the viewer and its buttons from ui.css, as in the app.
import "../theme/tokens.css";
import "../ui/ui.css";

let el: HTMLElement;
afterEach(() => el?.remove());

test("a diagram draws, but has no save tool: a PNG of it is not the file", async () => {
  expect(viewerFor("d.mmd")?.id).toBe("diagram");
  el = document.createElement("div");
  el.style.cssText = "position:relative;width:400px;height:336px";
  document.body.append(el);
  const h = mountDiagram(el, {
    url: "/fs/ws/d.mmd",
    onStatus: () => {},
    getContent: () => "graph TD\n  A[Start] --> B[End]",
    saveNew: async () => "d.mmd-edited.png",
  });
  expect(el.querySelector(".image-save")).toBeNull(); // saving would write a picture next to the text file
  expect(el.querySelector('button[aria-label="Rotate, flip and crop"]')).not.toBeNull(); // the view tools stay
  const img = el.querySelector<HTMLImageElement>(".image-viewer img")!;
  await vi.waitFor(
    () => expect(decodeURIComponent(img.src.split(",")[1] ?? "")).toContain("Start"),
    { timeout: 10000 },
  ); // mermaid drew the live text
  h.dispose();
});

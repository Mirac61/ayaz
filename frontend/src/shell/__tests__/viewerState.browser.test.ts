import { afterEach, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

const files = {
  list: async () => [],
  readText: async () => ({ content: "const x = 1;\n", mtime: 1000 }),
  gitHead: async () => ({ content: "", tracked: false }),
  gitIndex: async () => ({ content: "", staged: false }),
} as unknown as Files;

let ed: Editors | undefined;
afterEach(() => {
  ed?.detach(1, true);
  ed = undefined;
  document.body.replaceChildren();
});

test("a tab switch brings an image back at its zoom", async () => {
  const pane = document.createElement("div");
  pane.className = "pane";
  document.body.append(pane);
  ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, pane);

  await ed.open("pic.png", 1);
  const viewer = pane.querySelector<HTMLElement>(".image-viewer")!;
  const picture = () => pane.querySelector<HTMLImageElement>(".image-viewer img")!;
  viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
  expect(picture().style.transform).toContain("scale(1.25)");

  await ed.open("main.ts", 1); // away, so the viewer is disposed
  await ed.open("pic.png", 1); // and back

  await vi.waitFor(() => expect(picture().style.transform).toContain("scale(1.25)"));
});

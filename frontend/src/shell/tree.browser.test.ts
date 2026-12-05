import { createRef, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Files } from "../core/backend";
import { Tree, type TreeHandle } from "./Tree";

test('reveal of "./b.go" from a filtered tree leaves the filter and selects b.go without opening it', async () => {
  const style = document.createElement("style");
  style.textContent = ".tree { height: 300px; overflow: auto; } .tree-row { position: absolute; }";
  document.head.append(style);
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "a.go", dir: false },
      { name: "b.go", dir: false },
    ],
  };
  const files = {
    list: async (dir: string) => listed[dir] ?? [],
    find: async () => [{ path: "a.go", positions: [] }], // the filter shows a.go only, "b.go" is no row of it
  } as unknown as Files;
  const onOpen = vi.fn();
  const ref = createRef<TreeHandle>();
  createRoot(host).render(
    createElement(Tree, { ref, files, onOpen, onLeave() {}, onCommand() {}, git: () => undefined, onShow() {}, onCursor() {} }),
  );

  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(2));
  host.querySelector<HTMLElement>(".tree")!.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".tree-filter")).not.toBeNull());
  const box = host.querySelector<HTMLInputElement>(".tree-filter")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "a"); // an empty filter shows everything
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(1)); // filtered: a.go only

  await ref.current!.reveal("./b.go");
  await vi.waitFor(() => expect(host.querySelector(".tree-filter")).toBeNull());
  await new Promise((r) => setTimeout(r, 300)); // a late rows update must not pull the cursor back
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor")?.textContent).toContain("b.go"));
  expect(onOpen).not.toHaveBeenCalled();
});

test("Finder drops land in the folder under the pointer: a folder row is itself, a file row its folder, the tree the root", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "src", dir: true },
      { name: "a.go", dir: false },
    ],
    src: [{ name: "b.go", dir: false }],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const ref = createRef<TreeHandle>();
  createRoot(host).render(
    createElement(Tree, {
      ref,
      files,
      onOpen() {},
      onLeave() {},
      onCommand() {},
      git: () => undefined,
      onShow() {},
      onCursor() {},
    }),
  );
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(2));
  await ref.current!.reveal("src/b.go");
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(3));
  const dirs = [...host.querySelectorAll<HTMLElement>(".tree-row[data-file-drop-target]")].map((r) => [
    r.querySelector(".tree-name")!.textContent,
    r.dataset.dropDir,
  ]);
  expect(dirs).toEqual([
    ["src", "src"],
    ["b.go", "src"],
    ["a.go", ""],
  ]);
  const tree = host.querySelector<HTMLElement>(".tree")!;
  expect(tree.hasAttribute("data-file-drop-target") && tree.dataset.dropDir).toBe("");
});

test("HTML files expose inline browser button, p shortcut, and context menu for preview://", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "index.html", dir: false },
      { name: "ABOUT.HTML", dir: false },
    ],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const opened: string[] = [];
  const root = createRoot(host);
  root.render(
    createElement(Tree, {
      files,
      onOpen: (p) => opened.push(p),
      onLeave() {},
      onCommand() {},
      git: () => undefined,
      onShow() {},
      onCursor() {},
    }),
  );

  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(2));
  const rows = host.querySelectorAll<HTMLElement>(".tree-row");
  rows[0].querySelector<HTMLButtonElement>(".tree-action-btn")!.click();
  expect(opened).toEqual(["preview://index.html"]);

  const tree = host.querySelector<HTMLElement>(".tree")!;
  tree.focus();
  tree.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor")?.textContent).toContain("ABOUT.HTML"));
  tree.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
  expect(opened).toEqual(["preview://index.html", "preview://ABOUT.HTML"]);

  rows[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 20 }));
  await vi.waitFor(() => expect(document.querySelector(".ui-menu")).not.toBeNull());
  const browseItem = [...document.querySelectorAll<HTMLButtonElement>(".ui-menu button")].find((b) =>
    b.textContent?.includes("Open in Browser"),
  );
  expect(browseItem).toBeDefined();
  browseItem!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(opened).toEqual(["preview://index.html", "preview://ABOUT.HTML", "preview://index.html"]);
  root.unmount();
  host.remove();
});

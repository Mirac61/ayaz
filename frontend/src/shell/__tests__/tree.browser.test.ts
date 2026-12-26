import { createRef, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { setTreeDropHandler } from "../dnd";
import { Tree, type TreeHandle } from "../Tree";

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

test("the active file is revealed and selected when the tree is mounted or the file changes", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "src", dir: true },
      { name: "README.md", dir: false },
    ],
    src: [
      { name: "a.go", dir: false },
      { name: "b.go", dir: false },
    ],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const root = createRoot(host);
  const render = (activePath: string | null) =>
    root.render(
      createElement(Tree, {
        ref,
        files,
        activePath,
        onOpen() {},
        onLeave() {},
        onCommand() {},
        git: () => undefined,
        onShow() {},
        onCursor() {},
      }),
    );

  render(null);
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(2));
  render("src/a.go");
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("a.go"));
  expect(host.querySelectorAll(".tree-row")).toHaveLength(4);
  render("src/b.go");
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.go"));

  root.unmount();
  host.remove();
});

test("a slow reveal cannot select an active file that has since changed", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "src", dir: true },
      { name: "other", dir: true },
    ],
    other: [{ name: "b.go", dir: false }],
  };
  let resolveSrc: ((entries: { name: string; dir: boolean }[]) => void) | null = null;
  const files = {
    list: (dir: string) =>
      dir === "src"
        ? new Promise<{ name: string; dir: boolean }[]>((resolve) => (resolveSrc = resolve))
        : Promise.resolve(listed[dir] ?? []),
  } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const root = createRoot(host);
  const render = (activePath: string | null) =>
    root.render(
      createElement(Tree, {
        ref,
        files,
        activePath,
        onOpen() {},
        onLeave() {},
        onCommand() {},
        git: () => undefined,
        onShow() {},
        onCursor() {},
      }),
    );

  render(null);
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(2));
  render("src/a.go");
  await vi.waitFor(() => expect(resolveSrc).not.toBeNull());
  render("other/b.go");
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.go"));

  resolveSrc!([{ name: "a.go", dir: false }]);
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.go"));

  root.unmount();
  host.remove();
});

test("the active file stays the cursor when a row above it disappears", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [{ name: "src", dir: true }],
    src: [
      { name: "notes", dir: true },
      { name: "done.txt", dir: false },
      { name: "greet.go", dir: false },
    ],
    "src/notes": [{ name: "todo.txt", dir: false }],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const root = createRoot(host);
  const render = (activePath: string | null) =>
    root.render(
      createElement(Tree, {
        ref,
        files,
        activePath,
        onOpen() {},
        onLeave() {},
        onCommand() {},
        git: () => undefined,
        onShow() {},
        onCursor() {},
      }),
    );

  render("src/notes/todo.txt");
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(5));
  render("src/done.txt"); // cursor row 3, below the folder
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("done.txt"));

  // The file above is renamed away: the rows below move up by one. The cursor must stay on its file, not on row 3.
  const wrongly: string[] = [];
  const observer = new MutationObserver(() => {
    const row = host.querySelector(".tree-row.cursor .tree-name")?.textContent;
    if (row && row !== "done.txt") {
      wrongly.push(row);
    }
  });
  observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  listed["src/notes"] = [];
  await ref.current!.refresh(["src/notes/todo.txt"]);
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(4));
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("done.txt"));
  observer.disconnect();
  expect(wrongly).toEqual([]);

  root.unmount();
  host.remove();
});

test("a stale directory listing cannot replace the newest contents", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  let resolveOld: ((entries: { name: string; dir: boolean }[]) => void) | null = null;
  let srcRequests = 0;
  const files = {
    list: (dir: string) => {
      if (dir !== "src") {
        return Promise.resolve(dir === "" ? [{ name: "src", dir: true }] : []);
      }
      srcRequests++;
      if (srcRequests === 1) {
        return new Promise<{ name: string; dir: boolean }[]>((resolve) => (resolveOld = resolve));
      }
      return Promise.resolve([{ name: "b.go", dir: false }]);
    },
  } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const root = createRoot(host);
  root.render(
    createElement(Tree, {
      ref,
      files,
      activePath: null,
      onOpen() {},
      onLeave() {},
      onCommand() {},
      git: () => undefined,
      onShow() {},
      onCursor() {},
    }),
  );

  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(1));
  const oldReveal = ref.current!.reveal("src/a.go");
  await vi.waitFor(() => expect(resolveOld).not.toBeNull());
  await ref.current!.reveal("src/b.go");
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.go"));

  resolveOld!([{ name: "a.go", dir: false }]);
  await oldReveal;
  await vi.waitFor(() => expect(host.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.go"));
  const names = [...host.querySelectorAll(".tree-name")].map((node) => node.textContent);
  expect(names).toContain("b.go");
  expect(names).not.toContain("a.go");

  root.unmount();
  host.remove();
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

test("dragging a file onto a folder or root highlights the target and calls setTreeDropHandler", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:260px;height:240px;position:fixed;top:0;left:0";
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "docs", dir: true },
      { name: "a.ts", dir: false },
    ],
    docs: [{ name: "guide.md", dir: false }],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const opened: string[] = [];
  const moves: [string, string][] = [];
  setTreeDropHandler((from, toDir) => moves.push([from, toDir]));

  const root = createRoot(host);
  root.render(
    createElement(Tree, {
      ref,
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
  await ref.current!.reveal("docs/guide.md");
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(3));

  const rowOf = (name: string) =>
    [...host.querySelectorAll<HTMLElement>(".tree-row")].find((r) => r.querySelector(".tree-name")?.textContent === name)!;

  const dragBetween = (fromEl: HTMLElement, toEl: HTMLElement, toCenter = true) => {
    const fr = fromEl.getBoundingClientRect();
    const tr = toEl.getBoundingClientRect();
    const tx = tr.left + tr.width / 2;
    const ty = toCenter ? tr.top + tr.height / 2 : tr.bottom - 10;
    fromEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: fr.left + 10, clientY: fr.top + 10 }));
    window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: tx, clientY: ty }));
  };

  // 1. Drag a.ts -> guide.md: open folder "docs" + its entry "guide.md" get [data-drop-scope] as one seamless block
  const docsRow = rowOf("docs");
  const guideRow = rowOf("guide.md");
  const aRow = rowOf("a.ts");
  const tree = host.querySelector<HTMLElement>(".tree")!;
  dragBetween(aRow, guideRow);
  await vi.waitFor(() => {
    expect(tree.hasAttribute("data-drop-active")).toBe(true);
    expect(tree.hasAttribute("data-drop-root")).toBe(false);
    expect(docsRow.hasAttribute("data-drop-scope")).toBe(true);
    expect(guideRow.hasAttribute("data-drop-scope")).toBe(true);
    expect(aRow.hasAttribute("data-drop-scope")).toBe(false);
  });
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await vi.waitFor(() => expect(tree.hasAttribute("data-drop-active")).toBe(false));
  expect(moves).toEqual([["a.ts", "docs"]]);
  expect(opened).toEqual([]);

  // 2. Drag docs/guide.md -> a.ts (root file): whole .tree gets [data-drop-root], rows stay stripe-free
  dragBetween(guideRow, aRow);
  await vi.waitFor(() => {
    expect(tree.hasAttribute("data-drop-root")).toBe(true);
    expect(aRow.hasAttribute("data-drop-scope")).toBe(false);
    expect(docsRow.hasAttribute("data-drop-scope")).toBe(false);
  });
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await vi.waitFor(() => expect(tree.hasAttribute("data-drop-root")).toBe(false));
  expect(moves).toEqual([
    ["a.ts", "docs"],
    ["docs/guide.md", ""],
  ]);

  // 3. Drag docs folder onto its own child -> invalid, no highlight, no move
  dragBetween(docsRow, guideRow);
  await Promise.resolve();
  expect(docsRow.hasAttribute("data-drop-scope")).toBe(false);
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(moves.length).toBe(2);

  // 4. Window blur cancels an active drag cleanly (no stuck ghost or drop highlight)
  dragBetween(aRow, guideRow);
  await vi.waitFor(() => expect(tree.hasAttribute("data-drop-active")).toBe(true));
  expect(document.body.classList.contains("dragging")).toBe(true);
  window.dispatchEvent(new Event("blur"));
  await vi.waitFor(() => expect(tree.hasAttribute("data-drop-active")).toBe(false));
  expect(document.body.classList.contains("dragging")).toBe(false);
  expect(document.querySelector(".drag-ghost")).toBeNull();
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  expect(moves.length).toBe(2);

  // 5. mouseup re-evaluates element under pointer (covers scroll without intermediate mousemove)
  dragBetween(aRow, aRow);
  const gr = guideRow.getBoundingClientRect();
  window.dispatchEvent(
    new MouseEvent("mouseup", { bubbles: true, clientX: gr.left + gr.width / 2, clientY: gr.top + gr.height / 2 }),
  );
  expect(moves).toEqual([
    ["a.ts", "docs"],
    ["docs/guide.md", ""],
    ["a.ts", "docs"],
  ]);

  setTreeDropHandler(() => {});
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

test("a click on the free space under the rows asks for a new file, a click on a row still only opens the row", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "a.go", dir: false },
      { name: "b.go", dir: false },
    ],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const commands: string[] = [];
  const opened: string[] = [];
  const root = createRoot(host);
  root.render(
    createElement(Tree, {
      files,
      onOpen: (p) => opened.push(p),
      onLeave() {},
      onCommand: (id) => commands.push(id),
      git: () => undefined,
      onShow() {},
      onCursor() {},
    }),
  );
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(2));
  const tree = host.querySelector<HTMLElement>(".tree")!;

  // The box itself, not a row or the rows' wrapper: the empty stretch under the last row.
  tree.click();
  expect(commands).toEqual(["file.new"]);
  expect(document.activeElement).toBe(tree);
  expect(opened).toEqual([]);

  // A row keeps its own click; the box's handler must not run a second time on the bubble.
  host.querySelector<HTMLElement>(".tree-row")!.click();
  expect(commands).toEqual(["file.new"]);
  expect(opened).toEqual(["a.go"]);

  // The rows' wrapper is not the box either (the 4/6 px gutters beside a row must not open the prompt).
  host.querySelector<HTMLElement>(".tree-rows")!.click();
  expect(commands).toEqual(["file.new"]);

  root.unmount();
  host.remove();
});

test("right-click on the free space under the rows opens the folder menu", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "a.go", dir: false },
      { name: "b.go", dir: false },
    ],
  };
  const files = { list: async (dir: string) => listed[dir] ?? [] } as unknown as Files;
  const commands: [string, string | undefined][] = [];
  const root = createRoot(host);
  root.render(
    createElement(Tree, {
      files,
      onOpen() {},
      onLeave() {},
      onCommand: (id, arg) => commands.push([id, arg]),
      git: () => undefined,
      onShow() {},
      onCursor() {},
    }),
  );
  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(2));
  const tree = host.querySelector<HTMLElement>(".tree")!;

  // The box itself, not a row and not the rows' wrapper: the empty stretch under the last row.
  tree.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 200 }));
  await vi.waitFor(() => expect(document.querySelector(".ui-menu")).not.toBeNull());
  const labels = [...document.querySelectorAll(".ui-menu button")].map((b) => b.textContent ?? "");
  expect(labels.some((l) => l.includes("New file"))).toBe(true);
  expect(labels.some((l) => l.includes("New folder"))).toBe(true);

  const folder = [...document.querySelectorAll<HTMLButtonElement>(".ui-menu button")].find((b) =>
    b.textContent?.includes("New folder"),
  )!;
  folder.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(commands).toEqual([["file.new", "dir"]]);

  root.unmount();
  host.remove();
});

test("right-click on a row disables the reveal item in remote mode", async () => {
  const prevUrl = window.location.pathname + window.location.search + window.location.hash;
  window.history.replaceState(null, "", "?remote=1&host=vm&folder=/proj");
  const host = document.body.appendChild(document.createElement("div"));
  const files = { list: async (dir: string) => (dir === "" ? [{ name: "a.go", dir: false }] : []) } as unknown as Files;
  const commands: string[] = [];
  const root = createRoot(host);
  try {
    root.render(
      createElement(Tree, {
        files,
        onOpen() {},
        onLeave() {},
        onCommand: (id) => commands.push(id),
        git: () => undefined,
        onShow() {},
        onCursor() {},
      }),
    );
    await vi.waitFor(() => expect(host.querySelectorAll(".tree-row").length).toBe(1));
    const row = host.querySelector<HTMLElement>(".tree-row")!;
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    await vi.waitFor(() => expect(document.querySelector(".ui-menu")).not.toBeNull());

    const revealBtn = [...document.querySelectorAll<HTMLButtonElement>(".ui-menu button")].find((b) =>
      b.textContent?.includes("Reveal"),
    )!;
    expect(revealBtn.disabled).toBe(true);
    revealBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(commands).toEqual([]);
  } finally {
    root.unmount();
    host.remove();
    window.history.replaceState(null, "", prevUrl || "/");
  }
});

// A rename: the old file leaves the listing before the new one is there, and the new one lands on the old row number.
test("a reveal selects its file when that lands on the row the cursor was moved to earlier", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const file = (name: string) => ({ name, dir: false });
  let listed = [file("a.go"), file("c.go"), file("d.go")];
  const files = { list: async () => listed } as unknown as Files;
  const ref = createRef<TreeHandle>();
  const root = createRoot(host);
  root.render(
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
  const selected = () => host.querySelector(".tree-row.cursor .tree-name")?.textContent;

  await vi.waitFor(() => expect(host.querySelectorAll(".tree-row")).toHaveLength(3));
  host.querySelector(".tree")!.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
  await vi.waitFor(() => expect(selected()).toBe("c.go"));
  listed = [file("a.go"), file("d.go")];
  ref.current!.refresh(null);
  await vi.waitFor(() => expect(selected()).toBe("d.go"));
  listed = [file("a.go"), file("b.go"), file("d.go")];
  await ref.current!.reveal("b.go");
  await vi.waitFor(() => expect(selected()).toBe("b.go"));

  root.unmount();
  host.remove();
});

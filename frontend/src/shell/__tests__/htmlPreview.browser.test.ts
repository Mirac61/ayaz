import { afterEach, describe, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { PREVIEW } from "../../core/viewers";
import { viewCommands } from "../commands/view";
import type { Ctx } from "../commands/context";
import { Editors } from "../editors";
import { isHtmlPath } from "../Tree";
import "../../viewers/html";
import "../../theme/tokens.css";
import "../../ui/ui.css";
import "../shell.css";
import "../../viewers/html.css";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) {
    cleanup.pop()!();
  }
});

describe("HTML path & :browse command matrix", () => {
  test.each([
    { path: "index.html", isHtml: true, argOut: "preview://index.html", tabOut: "preview://index.html" },
    { path: "page.htm", isHtml: true, argOut: "preview://page.htm", tabOut: "preview://page.htm" },
    { path: "UPPER.HTML", isHtml: true, argOut: "preview://UPPER.HTML", tabOut: "preview://UPPER.HTML" },
    { path: "sub/Mixed.HtM", isHtml: true, argOut: "preview://sub/Mixed.HtM", tabOut: "preview://sub/Mixed.HtM" },
    { path: "./rel.html", isHtml: true, argOut: "preview://rel.html", tabOut: "preview://rel.html" },
    { path: "/abs/index.html", isHtml: true, argOut: null, tabOut: null },
    { path: "head://index.html", isHtml: true, argOut: null, tabOut: null },
    { path: "docs://guide.md", isHtml: false, argOut: null, tabOut: null },
    { path: "main.ts", isHtml: false, argOut: null, tabOut: null },
    { path: "folder.html/", isHtml: false, argOut: null, tabOut: null },
  ])("$path -> isHtml=$isHtml, :browse arg=$argOut, :browse active=$tabOut", async ({ path, isHtml, argOut, tabOut }) => {
    expect(isHtmlPath(path)).toBe(isHtml);

    const openedArg: string[] = [];
    const failsArg: string[] = [];
    const ctxArg = {
      ed: {
        active: 1,
        currentTab: () => undefined,
        open: vi.fn(async (p: string) => {
          openedArg.push(p);
          return 1;
        }),
      },
      say: () => {},
      fail: (m: string) => failsArg.push(m),
    } as unknown as Ctx;
    const browseArg = viewCommands(ctxArg).find((c) => c.id === "browser.open")!;
    await browseArg.run(path);
    if (argOut) {
      expect(openedArg).toEqual([argOut]);
      expect(failsArg).toEqual([]);
    } else {
      expect(openedArg).toEqual([]);
      expect(failsArg.length).toBe(1);
    }

    const openedTab: string[] = [];
    const failsTab: string[] = [];
    const ctxTab = {
      ed: {
        active: 1,
        currentTab: () => path,
        open: vi.fn(async (p: string) => {
          openedTab.push(p);
          return 1;
        }),
      },
      say: () => {},
      fail: (m: string) => failsTab.push(m),
    } as unknown as Ctx;
    const browseTab = viewCommands(ctxTab).find((c) => c.id === "browser.open")!;
    // Pass invalid fallback by clearing arg; if tab isn't browsable it falls back to default localhost:3000.
    await browseTab.run();
    if (tabOut) {
      expect(openedTab).toEqual([tabOut]);
    } else {
      expect(openedTab).not.toContain(`preview://${path}`);
    }
  });
});

describe("Editors HTML toggle × dirty indicator × split matrix", () => {
  function makeFiles(entries: Record<string, string>): Files {
    return {
      list: async () => [],
      readText: async (p: string) => ({ content: entries[p] ?? "<h1>Hello</h1>", mtime: 1000 }),
      gitHead: async () => ({ content: "", tracked: false }),
      gitIndex: async () => ({ content: "", staged: false }),
      write: async () => ({ mtime: 2000 }),
    } as unknown as Files;
  }

  test.each([
    { file: "index.html", dirty: false, split: false },
    { file: "index.html", dirty: true, split: false },
    { file: "ABOUT.HTML", dirty: false, split: true },
    { file: "ABOUT.HTML", dirty: true, split: true },
  ])(
    "$file (dirty=$dirty, split=$split) toggles preview:// and syncs dirty badge + toolbar geometry",
    async ({ file, dirty, split }) => {
      const wb = document.createElement("div");
      wb.className = split ? "workbench" : "workbench single-pane";
      wb.style.cssText = "position:relative;width:700px;height:400px";
      const tabHost = document.createElement("div");
      const paneEl = document.createElement("div");
      paneEl.className = "pane active";
      paneEl.style.cssText = "position:absolute;inset:0";
      wb.append(tabHost, paneEl);
      document.body.append(wb);

      const ed = new Editors(makeFiles({ [file]: "<h1>Initial</h1>" }), "/ws", "", () => {});
      ed.setTabHost(tabHost);
      ed.attach(1, paneEl);
      cleanup.push(() => {
        ed.detach(1, true);
        wb.remove();
      });

      await ed.open(file, 1);
      expect(paneEl.querySelector(".render-toggle")).not.toBeNull();

      if (dirty) {
        await ed.edit(file, [{ from: 0, to: 16, insert: "<h1>Unsaved</h1>" }]);
      }

      // Toggle from source -> preview://
      expect(ed.toggleRendered()).toBe(true);
      expect(ed.currentTab(1)).toBe(`${PREVIEW}${file}`);
      const frame = paneEl.querySelector<HTMLIFrameElement>(".html-preview iframe");
      expect(frame).not.toBeNull();
      expect(frame!.srcdoc).toContain(dirty ? "<h1>Unsaved</h1>" : "<h1>Initial</h1>");

      // Dirty dot must match in BOTH top tab strip and split pane header!
      const stripDirty = tabHost.querySelector(".tab.active .dirty");
      const paneDirty = paneEl.querySelector(".pane-name .dirty");
      expect(Boolean(stripDirty)).toBe(dirty);
      expect(Boolean(paneDirty)).toBe(dirty);

      // Geometry: .render-toggle sits inside .html-preview-bar without overlapping "Open in system browser".
      const bar = paneEl.querySelector<HTMLElement>(".html-preview-bar")!;
      const extBtn = bar.querySelectorAll<HTMLButtonElement>("button.ui-icon")[1]!;
      const toggleBtn = paneEl.querySelector<HTMLElement>(":scope > .render-toggle")!;
      const barRect = bar.getBoundingClientRect();
      const extRect = extBtn.getBoundingClientRect();
      const toggleRect = toggleBtn.getBoundingClientRect();
      expect(toggleRect.top).toBeGreaterThanOrEqual(barRect.top);
      expect(toggleRect.bottom).toBeLessThanOrEqual(barRect.bottom);
      expect(extRect.right).toBeLessThanOrEqual(toggleRect.left);

      // Toggle back from preview:// -> source
      toggleBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await vi.waitFor(() => expect(ed.currentTab(1)).toBe(file));
      expect(paneEl.querySelector(".cm-editor")).not.toBeNull();
    },
  );

  test("clicking the shown preview tab remounts it, unlike a browser tab", async () => {
    const paneEl = document.createElement("div");
    paneEl.className = "pane";
    document.body.append(paneEl);
    const ed = new Editors(makeFiles({}), "/ws", "", () => {});
    ed.attach(1, paneEl);
    cleanup.push(() => {
      ed.detach(1, true);
      paneEl.remove();
    });

    await ed.open("preview://index.html", 1);
    const frame = paneEl.querySelector(".html-preview iframe");
    expect(frame).not.toBeNull();

    await ed.open("preview://index.html", 1); // a tab click: the preview refreshes, only browser tabs stay put
    expect(paneEl.querySelector(".html-preview iframe")).not.toBe(frame);
  });

  test("virtual head://index.html neither shows render-toggle nor toggles into preview://", async () => {
    const paneEl = document.createElement("div");
    paneEl.className = "pane";
    paneEl.style.cssText = "position:relative;width:400px;height:250px";
    document.body.append(paneEl);
    const ed = new Editors(makeFiles({}), "/ws", "", () => {});
    ed.attach(1, paneEl);
    cleanup.push(() => {
      ed.detach(1, true);
      paneEl.remove();
    });

    await ed.buffers.virtual("head://index.html", "<h1>HEAD</h1>");
    await ed.open("head://index.html", 1);
    expect(paneEl.querySelector(".render-toggle")).toBeNull();
    expect(ed.toggleRendered()).toBe(false);
    expect(ed.currentTab(1)).toBe("head://index.html");
  });

  test("external /abs/index.html neither shows render-toggle nor toggles into preview://", async () => {
    const paneEl = document.createElement("div");
    paneEl.className = "pane";
    paneEl.style.cssText = "position:relative;width:400px;height:250px";
    document.body.append(paneEl);
    const ed = new Editors(makeFiles({ "/abs/index.html": "<h1>ABS</h1>" }), "/ws", "", () => {});
    ed.attach(1, paneEl);
    cleanup.push(() => {
      ed.detach(1, true);
      paneEl.remove();
    });

    await ed.open("/abs/index.html", 1);
    expect(paneEl.querySelector(".render-toggle")).toBeNull();
    expect(ed.toggleRendered()).toBe(false);
    expect(ed.currentTab(1)).toBe("/abs/index.html");
  });
});

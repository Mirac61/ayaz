import { afterEach, expect, test } from "vitest";
import type { Files } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../../ui/ui.css";
import "../shell.css";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) {
    cleanup.pop()!();
  }
  loadSettings("");
});

function makeFiles(entries: Record<string, string>): Files {
  return {
    list: async () => [],
    readText: async (p: string) => ({ content: entries[p] ?? "", mtime: 1000 }),
    gitHead: async () => ({ content: "", tracked: false }),
    gitIndex: async () => ({ content: "", staged: false }),
    write: async () => ({ mtime: 2000 }),
  } as unknown as Files;
}

async function mount(file: string, content: string, split = false) {
  const wb = document.createElement("div");
  wb.className = split ? "workbench" : "workbench single-pane";
  wb.style.cssText = "position:relative;width:700px;height:400px";
  const tabHost = document.createElement("div");
  const paneEl = document.createElement("div");
  paneEl.className = "pane active";
  paneEl.style.cssText = "position:absolute;inset:0";
  wb.append(tabHost, paneEl);
  document.body.append(wb);
  const ed = new Editors(makeFiles({ [file]: content }), "/ws", "", () => {});
  ed.setTabHost(tabHost);
  ed.attach(1, paneEl);
  cleanup.push(() => {
    ed.detach(1, true);
    wb.remove();
  });
  await ed.open(file, 1);
  return { paneEl };
}

test.each([false, true])("the render toggle sits fully below a visible breadcrumb panel (split=%s)", async (split) => {
  loadSettings("");
  const { paneEl } = await mount("docs/guide.md", "# Guide\n\nText\n", split);
  const crumb = paneEl.querySelector<HTMLElement>(".cm-breadcrumb")!;
  const toggle = paneEl.querySelector<HTMLElement>(":scope > .render-toggle")!;
  expect(getComputedStyle(crumb).display).not.toBe("none");
  const crumbRect = crumb.getBoundingClientRect();
  const toggleRect = toggle.getBoundingClientRect();
  expect(crumbRect.height).toBeGreaterThan(0);
  const paneRect = paneEl.getBoundingClientRect();
  expect(toggleRect.top).toBeGreaterThanOrEqual(crumbRect.bottom);
  expect(toggleRect.bottom).toBeLessThanOrEqual(paneRect.bottom);
});

test("without a breadcrumb panel the render toggle keeps its top inset", async () => {
  loadSettings('{"breadcrumb": false}');
  const { paneEl } = await mount("docs/guide.md", "# Guide\n\nText\n");
  const crumb = paneEl.querySelector<HTMLElement>(".cm-breadcrumb")!;
  const toggle = paneEl.querySelector<HTMLElement>(":scope > .render-toggle")!;
  expect(getComputedStyle(crumb).display).toBe("none");
  const paneRect = paneEl.getBoundingClientRect();
  const toggleRect = toggle.getBoundingClientRect();
  expect(toggleRect.top - paneRect.top).toBeLessThan(27);
  expect(toggleRect.bottom).toBeLessThanOrEqual(paneRect.bottom);
});

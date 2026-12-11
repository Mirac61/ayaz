import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { ContextMenu, type MenuItem } from "./ui";
import "./ui.css";

const mounted: { root: Root; host: HTMLElement }[] = [];
afterEach(() => {
  while (mounted.length) {
    const m = mounted.pop()!;
    m.root.unmount();
    m.host.remove();
  }
});

function mount(items: MenuItem[], onClose = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  root.render(createElement(ContextMenu, { at: { x: 10, y: 10 }, items, onClose }));
  return onClose;
}

const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
const rows = () => [...document.querySelectorAll<HTMLElement>(".ui-menu button .ui-menu-label")].map((e) => e.textContent);
const heading = () => document.querySelector<HTMLElement>(".ui-menu-head")?.textContent;
const selected = () => document.querySelector<HTMLElement>(".ui-menu button.sel .ui-menu-label")?.textContent;

function menu(picked: string[]): MenuItem[] {
  return [
    { label: "Refactor", heading: true },
    { label: "Rename symbol…", run: () => picked.push("rename") },
    { label: "Extract…", run: () => picked.push("extract") },
    { separator: true, label: "-" },
    { label: "Format document", run: () => picked.push("format") },
  ];
}

test("the headings are no rows: the keyboard starts on the first action and skips the separator", async () => {
  const picked: string[] = [];
  mount(menu(picked));
  await vi.waitFor(() => expect(rows()).toEqual(["Rename symbol…", "Extract…", "Format document"]));
  expect(heading()).toBe("Refactor");
  expect(selected()).toBe("Rename symbol…");

  key("ArrowDown");
  await vi.waitFor(() => expect(selected()).toBe("Extract…"));
  key("ArrowDown"); // over the separator to the formatter
  await vi.waitFor(() => expect(selected()).toBe("Format document"));
  key("ArrowDown"); // wraps, past the heading, to the first action
  await vi.waitFor(() => expect(selected()).toBe("Rename symbol…"));
});

test("Enter runs the picked entry and closes the menu", async () => {
  const picked: string[] = [];
  const onClose = mount(menu(picked));
  await vi.waitFor(() => expect(selected()).toBe("Rename symbol…"));

  key("ArrowDown");
  await vi.waitFor(() => expect(selected()).toBe("Extract…"));
  key("Enter");

  expect(picked).toEqual(["extract"]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a click on a row runs it", async () => {
  const picked: string[] = [];
  mount(menu(picked));
  await vi.waitFor(() => expect(rows()).toHaveLength(3));

  [...document.querySelectorAll<HTMLElement>(".ui-menu button")]
    .find((b) => b.textContent?.includes("Format"))!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(picked).toEqual(["format"]);
});

test("Esc closes the menu", async () => {
  const onClose = mount(menu([]));
  await vi.waitFor(() => expect(rows()).toHaveLength(3));

  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
});

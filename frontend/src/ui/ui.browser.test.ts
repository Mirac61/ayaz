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
const topRows = () =>
  [...document.querySelectorAll<HTMLElement>(".ui-menu:not(.sub) button .ui-menu-label")].map((e) => e.textContent);
const subRows = () => [...document.querySelectorAll<HTMLElement>(".ui-menu.sub button .ui-menu-label")].map((e) => e.textContent);
const sel = (where: string) => document.querySelector<HTMLElement>(`${where} button.sel .ui-menu-label`)?.textContent;

function menu(picked: string[]): MenuItem[] {
  return [
    {
      label: "Refactor",
      submenu: [
        { label: "Rename symbol…", run: () => picked.push("rename") },
        { separator: true, label: "-" },
        { label: "Extract…", run: () => picked.push("extract") },
      ],
    },
    { separator: true, label: "-" },
    { label: "Format document", run: () => picked.push("format") },
  ];
}

test("a submenu opens on click, skips separators and runs its entry", async () => {
  const picked: string[] = [];
  const onClose = mount(menu(picked));
  await vi.waitFor(() => expect(topRows()).toEqual(["Refactor", "Format document"]));
  expect(subRows()).toEqual([]);

  // A click on the parent only opens the submenu; the menu stays.
  document.querySelector<HTMLElement>(".ui-menu:not(.sub) button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  await vi.waitFor(() => expect(subRows()).toEqual(["Rename symbol…", "Extract…"]));
  expect(onClose).not.toHaveBeenCalled();
  expect(sel(".ui-menu.sub")).toBe("Rename symbol…");

  // Down skips the separator, Enter runs the entry and closes both levels.
  key("ArrowDown");
  await vi.waitFor(() => expect(sel(".ui-menu.sub")).toBe("Extract…"));
  key("Enter");
  expect(picked).toEqual(["extract"]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("ArrowRight opens the submenu, ArrowLeft closes only it", async () => {
  const picked: string[] = [];
  const onClose = mount(menu(picked));
  await vi.waitFor(() => expect(topRows()).toEqual(["Refactor", "Format document"]));

  key("ArrowRight");
  await vi.waitFor(() => expect(subRows()).toEqual(["Rename symbol…", "Extract…"]));

  key("ArrowLeft");
  await vi.waitFor(() => expect(subRows()).toEqual([]));
  expect(onClose).not.toHaveBeenCalled();

  // Down lands on Format document (the separator is no row), Enter runs it.
  key("ArrowDown");
  await vi.waitFor(() => expect(sel(".ui-menu")).toBe("Format document"));
  key("Enter");
  expect(picked).toEqual(["format"]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Esc closes an open submenu first, a second Esc the menu", async () => {
  const onClose = mount(menu([]));
  await vi.waitFor(() => expect(topRows()).toEqual(["Refactor", "Format document"]));

  key("ArrowRight");
  await vi.waitFor(() => expect(subRows()).toEqual(["Rename symbol…", "Extract…"]));

  key("Escape");
  await vi.waitFor(() => expect(subRows()).toEqual([]));
  expect(onClose).not.toHaveBeenCalled();

  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
});

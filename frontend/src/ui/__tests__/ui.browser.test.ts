import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { ContextMenu, type MenuItem } from "../ui";
import "../ui.css";

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function renderMenu(items: MenuItem[], onClose = () => {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(ContextMenu, { at: { x: 10, y: 10 }, items, onClose }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

test("ContextMenu skips disabled items on arrow navigation and starts on first enabled item", async () => {
  const ran: string[] = [];
  let closed = 0;
  renderMenu(
    [
      { label: "First (disabled)", disabled: true, run: () => ran.push("first") },
      { label: "Second", run: () => ran.push("second") },
      { label: "Third (disabled)", disabled: true, run: () => ran.push("third") },
      { label: "Fourth", run: () => ran.push("fourth") },
    ],
    () => closed++,
  );

  await vi.waitFor(() => expect(document.querySelectorAll(".ui-menu button").length).toBe(4));
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".ui-menu button")];

  expect(buttons()[0].disabled).toBe(true);
  expect(getComputedStyle(buttons()[0]).cursor).toBe("default");
  expect(buttons()[1].classList.contains("sel")).toBe(true);

  press("ArrowDown");
  await vi.waitFor(() => expect(buttons()[3].classList.contains("sel")).toBe(true));
  expect(buttons()[2].classList.contains("sel")).toBe(false);

  press("ArrowUp");
  await vi.waitFor(() => expect(buttons()[1].classList.contains("sel")).toBe(true));

  press("Enter");
  expect(ran).toEqual(["second"]);
  expect(closed).toBe(1);
});

test("ContextMenu ignores Enter and mousedown when all or target items are disabled", async () => {
  const ran: string[] = [];
  let closed = 0;
  renderMenu(
    [
      { label: "Only disabled", disabled: true, run: () => ran.push("disabled") },
      { label: "Also disabled", disabled: true, run: () => ran.push("disabled2") },
    ],
    () => closed++,
  );

  await vi.waitFor(() => expect(document.querySelectorAll(".ui-menu button").length).toBe(2));
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".ui-menu button")];
  expect(buttons.some((b) => b.classList.contains("sel"))).toBe(false);

  press("ArrowDown");
  press("Enter");
  buttons[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(ran).toEqual([]);
  expect(closed).toBe(0);
});

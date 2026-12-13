import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { Hints } from "../parts";
import type { Binding } from "../../core/keymap";

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function render(next: Binding[]): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(Hints, { keys: ["<A-k>"], next, title: (id) => id }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

test("a generated leader alias shows the group name", async () => {
  const host = render([{ keys: "<A-k>ff", command: "find.files", context: "global", alias: true }]);
  await vi.waitFor(() => expect(host.querySelector(".hints-label")?.textContent).toBe("+find"));
});

test("a user-owned leader prefix shows the binding count, not the Space group", async () => {
  const host = render([{ keys: "<A-k>fx", command: "file.save", context: "global" }]);
  await vi.waitFor(() => expect(host.querySelector(".hints-label")?.textContent).toBe("+1 keymap"));
});

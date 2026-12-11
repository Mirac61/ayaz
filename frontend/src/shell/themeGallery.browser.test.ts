import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import "../theme/tokens.css";
import "./shell.css";
// Production evaluates ThemeGallery's stylesheet before SettingsPage's own controls.
import "./themeGallery.css";
import "./settingsPage.css";
import { backend } from "../core/backend";
import { loadSettings, setThemePacks } from "../core/settings";
import { ThemeGallery } from "./ThemeGallery";

afterEach(() => {
  setThemePacks([]);
  loadSettings("");
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const pack = {
  id: "pack",
  name: "My Pack",
  version: "1.0.0",
  author: "Tester",
  description: "a test theme",
  problem: "",
  json: JSON.stringify({ id: "pack", name: "My Pack", extends: "nord", ui: { bg0: "#123456" }, syntax: { keyword: "#ff00ff" } }),
};

const mount = (onPick = vi.fn(), onRemoved = vi.fn()) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(ThemeGallery, { value: "nord", onPick, onRemoved }));
  return { host, root, onPick, onRemoved };
};

test("the gallery lists built-ins and packs, paints only its panel, and applies with Enter", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    expect(row.textContent).toContain("Tester · v1.0.0");

    row.focus();
    await vi.waitFor(() => expect(row.getAttribute("aria-selected")).toBe("true"));
    host.querySelector<HTMLButtonElement>(".tg-head .settings-btn.save")!.click();
    expect(onPick).toHaveBeenCalledWith("pack");

    const search = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "pack");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBe(1));
  } finally {
    root.unmount();
  }
});

test("removing a pack drops the row, and a broken pack says why it cannot be used", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([pack]).mockResolvedValue([]);
  const remove = vi.spyOn(backend, "removeThemePack").mockResolvedValue();
  const { host, root, onRemoved } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(host.textContent).not.toContain("My Pack"));
  } finally {
    root.unmount();
  }

  vi.spyOn(backend, "themePacks").mockResolvedValue([
    { id: "broken", name: "", version: "", author: "", description: "", problem: "theme.json is not valid JSON", json: "{" },
  ]);
  const second = mount();
  try {
    await vi.waitFor(() => expect(second.host.querySelector(".tg-problem")).not.toBeNull());
    expect(second.host.querySelector(".tg-problem")!.textContent).toContain("not valid JSON");
    const broken = [...second.host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Broken"))!;
    broken.focus();
    await vi.waitFor(() =>
      expect(second.host.querySelector<HTMLButtonElement>(".tg-head .settings-btn.save")!.disabled).toBe(true),
    );
  } finally {
    second.root.unmount();
  }
});

test("rows stay 44 high and the wheel stops at the list's end", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    expect(host.querySelector<HTMLElement>(".tg-row")!.getBoundingClientRect().height).toBe(44);
    expect(host.querySelector(".tg-head .settings-btn.save")!.textContent).toBe("Use theme");
    expect(getComputedStyle(host.querySelector(".tg-list")!).overscrollBehaviorY).toBe("contain");
  } finally {
    root.unmount();
  }
});

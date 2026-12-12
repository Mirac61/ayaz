import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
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

test("the gallery lists built-ins and packs, moves with the arrows, and applies with Enter and Use theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    expect(row.textContent).toContain("Tester · v1.0.0");

    // The arrows move the selection from row to row.
    const rows = [...host.querySelectorAll<HTMLElement>(".tg-row")];
    rows[0].focus();
    await vi.waitFor(() => expect(rows[0].getAttribute("aria-selected")).toBe("true"));
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(rows[1].getAttribute("aria-selected")).toBe("true"));

    // Enter applies the focused row.
    row.focus();
    await vi.waitFor(() => expect(row.getAttribute("aria-selected")).toBe("true"));
    await userEvent.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith("pack");

    // Use theme applies the selected row as well.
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

  const confirmBar = () =>
    vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });
  const clickConfirm = (bar: HTMLElement, label: string) =>
    [...bar.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!.click();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    // Deleting a hand-built pack is permanent, so a confirmation comes first and nothing is deleted yet.
    clickConfirm(await confirmBar(), "Cancel");
    await vi.waitFor(() => expect(host.querySelector(".tg-confirm")).toBeNull());
    expect(remove).not.toHaveBeenCalled();

    // Ask again and confirm: now the pack goes.
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    clickConfirm(await confirmBar(), "Remove");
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

test("a pack folder named like a built-in keeps the built-in usable and says why the folder was skipped", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([
    {
      id: "nord",
      name: "Impostor",
      version: "",
      author: "",
      description: "",
      problem: "",
      json: JSON.stringify({ id: "nord", extends: "paper" }),
    },
  ]);
  const { host, root, onPick } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find(
      (r) => r.querySelector(".tg-name")?.textContent === "Nord",
    )!;
    expect(nord.className).not.toContain("broken");
    expect(nord.textContent).toContain("built-in theme");
    expect(nord.querySelector(".tg-note")).not.toBeNull();

    // The built-in stays usable; only the rejected folder is skipped.
    nord.focus();
    await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
    await userEvent.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith("nord");
  } finally {
    root.unmount();
  }
});

test("removing a pack is refused while a saved settings theme extends it", async () => {
  setThemePacks([pack]);
  loadSettings('{"themes": {"mine": {"extends": "pack"}}}');
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const remove = vi.spyOn(backend, "removeThemePack").mockResolvedValue();
  const { host, root } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    const bar = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });
    [...bar.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(host.querySelector(".tg-confirm")).toBeNull());
    expect(remove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("still extends");
  } finally {
    root.unmount();
  }
});

test("a removal completes even when the refreshed pack list fails", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([pack]).mockRejectedValueOnce(new Error("listing failed"));
  const remove = vi.spyOn(backend, "removeThemePack").mockResolvedValue();
  const { host, root, onRemoved } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    const bar = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });
    [...bar.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(host.textContent).not.toContain("My Pack"));
  } finally {
    root.unmount();
  }
});

test("Enter on a pack's Remove button asks instead of applying the theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.focus();
    await userEvent.keyboard("{Enter}");
    expect(onPick).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(host.querySelector(".tg-confirm")).not.toBeNull());
  } finally {
    root.unmount();
  }
});

test("a settings theme added while the gallery is open appears without a remount", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = mount();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    loadSettings('{"themes": {"fresh": {"extends": "nord"}}}');
    // The parent rerenders with the same props; the list must be derived, not memoized on packs.
    root.render(createElement(ThemeGallery, { value: "nord", onPick: () => {}, onRemoved: () => {} }));
    await vi.waitFor(() => expect([...host.querySelectorAll(".tg-name")].map((e) => e.textContent)).toContain("Fresh"));
  } finally {
    root.unmount();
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

test("the check marks the applied theme, a settings.json theme is not Built-in, and Use theme disarms when filtered out", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  loadSettings('{"theme": "nord", "themes": {"mine": {"extends": "paper"}}}');
  const { host, root } = mount(); // the draft names nord, which is also the applied theme here

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
    await vi.waitFor(() => expect(nord.querySelector(".tg-check")).not.toBeNull());

    const mine = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Mine"))!;
    expect(mine.textContent).toContain("settings.json");
    expect(mine.textContent).not.toContain("Built-in");

    // Filter the selected row away: Use theme must not stay armed.
    const search = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "paper");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>(".tg-head .settings-btn.save")!.disabled).toBe(true));
    // The selected row is filtered away: the first visible result must still be reachable with the keyboard.
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    expect(paper.tabIndex).toBe(0);
  } finally {
    root.unmount();
  }
});

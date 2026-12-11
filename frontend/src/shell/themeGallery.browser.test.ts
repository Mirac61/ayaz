import { page } from "vitest/browser";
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
import { BUILTIN_THEMES } from "../theme/themes";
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
  json: JSON.stringify({
    id: "pack",
    name: "My Pack",
    extends: "nord",
    ui: { bg0: "#123456" },
    syntax: { keyword: "#ff00ff" },
  }),
};

function render(onPick = vi.fn(), onRemoved = vi.fn(), onGlass = vi.fn(), glass = false) {
  const onFollow = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass,
      followsSystem: false,
      light: "paper",
      dark: "graphite",
      onPick,
      onGlass,
      onFollow,
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved,
    }),
  );
  return { host, root, onPick, onRemoved, onGlass, onFollow };
}

test("the gallery previews only its panel, moves with the arrows, and applies with Enter and Use theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick, onGlass, onFollow } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    expect(row).toBeDefined();
    expect(row.textContent).toContain("Tester · v1.0.0");

    // The preview paints only the panel; the window keeps its own theme.
    const windowBg = getComputedStyle(document.documentElement).getPropertyValue("--bg-0").trim();
    row.focus();
    await vi.waitFor(() => {
      const panel = host.querySelector<HTMLElement>(".tg-preview")!;
      expect(panel.style.getPropertyValue("--bg-0")).toBe("#123456");
      expect(panel.style.getPropertyValue("--syn-keyword")).toBe("#ff00ff");
      expect(panel.style.getPropertyValue("color-scheme")).toBe("dark");
    });
    expect(getComputedStyle(document.documentElement).getPropertyValue("--bg-0").trim()).toBe(windowBg);

    // A code span really carries a syntax class, and the mounted rules colour exactly that class.
    await vi.waitFor(
      () => {
        const span = host.querySelector<HTMLElement>(".tg-code span[class]");
        expect(span).not.toBeNull();
        const rules = document.head.querySelector('style[data-ayaz="theme-preview-syntax"]')!.textContent!;
        for (const cls of span!.className.split(" ")) {
          expect(rules).toContain(cls);
        }
      },
      { timeout: 5000 },
    );

    // A light preview sets color-scheme: light on the panel.
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    paper.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>(".tg-preview")!.style.getPropertyValue("color-scheme")).toBe("light"),
    );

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
    host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();
    expect(onPick).toHaveBeenCalledWith("pack");

    const md = [...host.querySelectorAll<HTMLButtonElement>(".tg-tab")].find((b) => b.textContent?.includes("README.md"))!;
    md.click();
    await vi.waitFor(() => expect(host.querySelector(".tg-md")).not.toBeNull());
    expect(host.querySelector(".tg-entry.active")!.textContent).toContain("README.md");

    // the search narrows the list, the icon tab is an honest empty state
    const search = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "pack");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBe(1));

    host.querySelectorAll<HTMLButtonElement>(".tg-kind button")[1].click();
    await vi.waitFor(() => expect(host.querySelector(".tg-empty")).not.toBeNull());
    host.querySelectorAll<HTMLButtonElement>(".tg-kind button")[0].click();
    await vi.waitFor(() => expect(host.querySelector(".tg-filter")).not.toBeNull());

    // light and dark are separate lists; the switch hands the transparency to the form
    const again = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(again, "");
    again.dispatchEvent(new Event("input", { bubbles: true }));
    const light = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Light")!;
    light.click();
    await vi.waitFor(() =>
      expect([...host.querySelectorAll(".tg-name")].every((n) => (n.textContent ?? "").trim() !== "Graphite")).toBe(true),
    );
    await vi.waitFor(() => expect(host.textContent).toContain("Paper"));

    const switches = host.querySelectorAll<HTMLButtonElement>(".tg-switch .set-switch");
    switches[0].click();
    expect(onFollow).toHaveBeenCalledWith(true);
    switches[1].click();
    expect(onGlass).toHaveBeenCalledWith(true);

    // the editor's highlight rules are mounted so the sample is coloured in this window too
    expect(document.head.querySelector('style[data-ayaz="theme-preview-syntax"]')).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("Esc restores the selection and the preview to the applied theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  loadSettings('{"theme": "nord"}');
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>(".tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#123456"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>(".tg-preview")!.style.getPropertyValue("--bg-0")).toBe(BUILTIN_THEMES.nord.ui.bg0),
    );
    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
    expect(nord.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(nord);
  } finally {
    root.unmount();
  }
});

test("removing a pack asks the page, then drops the row and tells it", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([pack]).mockResolvedValue([]);
  const onRemove = vi.fn(async () => true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onRemoved = vi.fn();
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: false,
      followsSystem: false,
      light: "paper",
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove,
      onRemoved,
    }),
  );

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
    expect(onRemove).not.toHaveBeenCalled();

    // Ask again and confirm: now the page is asked and the pack goes.
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    clickConfirm(await confirmBar(), "Remove");
    await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(onRemoved).toHaveBeenCalledWith("pack"));
    await vi.waitFor(() => expect(host.textContent).not.toContain("My Pack"));
  } finally {
    root.unmount();
  }
});

test("a refused remove keeps the pack in the list", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const onRemove = vi.fn(async () => false);
  const onRemoved = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: false,
      followsSystem: false,
      light: "paper",
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove,
      onRemoved,
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    const confirm = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });
    [...confirm.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("pack"));
    expect(host.textContent).toContain("My Pack");
    expect(onRemoved).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("a broken pack is listed with its reason and cannot be applied", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([
    { id: "broken", name: "", version: "", author: "", description: "", problem: "theme.json is not valid JSON", json: "{" },
  ]);
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-problem")).not.toBeNull());
    expect(host.querySelector(".tg-problem")!.textContent).toContain("not valid JSON");
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Broken"))!;
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.disabled).toBe(true),
    );
  } finally {
    root.unmount();
  }
});

test("transparent shows the theme's own wallpaper", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), true);
  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-wallpaper")).not.toBeNull());
  } finally {
    root.unmount();
  }
});

test("appearance controls use settings rows and the preview keeps workbench geometry", async () => {
  await page.viewport(1280, 900);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "themeBackground").mockResolvedValue("");
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:1080px;height:720px;display:flex";
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: true,
      followsSystem: true,
      light: "paper",
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    expect(host.querySelectorAll(".tg-options .set-row")).toHaveLength(2);
    expect(host.querySelector(".tg-side .tg-filter")).not.toBeNull();
    // the desktop is light here, so the light slot is the one being edited
    expect(host.querySelector(".tg-preview-head h2")!.textContent).toBe("Paper");
    expect(host.querySelector(".tg-preview-head .settings-btn.save")!.textContent).toBe("Use for light");

    const height = (selector: string) => host.querySelector(selector)!.getBoundingClientRect().height;
    expect(height(".tg-titlebar")).toBe(40);
    expect(height(".tg-row")).toBe(44);
    expect(height(".tg-entry")).toBe(28);
    expect(height(".tg-statusbar")).toBe(28);
    expect(host.querySelector(".tg-sidebar")!.getBoundingClientRect().width).toBe(248);
    expect(host.querySelector(".tg-mode")!.textContent).toBe("normal");
    expect(host.textContent).not.toContain("0 problems");
    // the wheel stops at the list's end instead of scrolling the settings pane
    expect(getComputedStyle(host.querySelector(".tg-list")!).overscrollBehaviorY).toBe("contain");

    const imageTab = [...host.querySelectorAll<HTMLButtonElement>(".tg-tab")].find((b) =>
      b.textContent?.includes("preview.png"),
    )!;
    imageTab.click();
    await vi.waitFor(() => expect(host.querySelector(".tg-photo svg.tg-wallpaper")).not.toBeNull());
    const gradients = [...host.querySelectorAll("linearGradient")].map((g) => g.id);
    expect(gradients).toHaveLength(2);
    expect(new Set(gradients).size).toBe(2);
  } finally {
    root.unmount();
  }
});

test("system controls keep their gallery styling in a narrow pane with production CSS order", async () => {
  await page.viewport(800, 900);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const host = document.body.appendChild(document.createElement("div"));
  host.className = "settings-pane gallery";
  host.style.cssText = "width:500px;height:720px;padding:0;display:flex";
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: false,
      followsSystem: true,
      light: "paper",
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-slot select")).toHaveLength(2));
    for (const select of host.querySelectorAll(".tg-slot select")) {
      const style = getComputedStyle(select);
      expect(style.width).toBe("136px");
      expect(style.backgroundImage).toContain("linear-gradient");
    }
    expect(getComputedStyle(host.querySelector(".tg-appearance-control")!).flexShrink).toBe("1");
    await vi.waitFor(() => {
      const options = host.querySelector(".tg-options")!;
      expect(options.scrollWidth).toBeLessThanOrEqual(options.clientWidth);
      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
    });
  } finally {
    root.unmount();
  }
});

test("with System on, a slot lists only its own tone and Use fills that slot", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "themeBackground").mockResolvedValue("");
  const onLight = vi.fn();
  const onDark = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "paper",
      glass: false,
      followsSystem: true,
      light: "paper",
      dark: "nord",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight,
      onDark,
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );

  const names = () => [...host.querySelectorAll(".tg-name")].map((n) => n.textContent ?? "");
  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    const chips = () => [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")];
    expect(chips().map((b) => b.textContent)).toEqual(["Light", "Dark"]);

    chips()[0].click();
    await vi.waitFor(() => expect(names()).toContain("Paper"));
    expect(names()).not.toContain("Graphite");
    expect(host.querySelector(".tg-preview-head .settings-btn.save")!.textContent).toBe("Use for light");

    chips()[1].click();
    await vi.waitFor(() => expect(names()).toContain("Graphite"));
    expect(names()).not.toContain("Paper");
    expect(host.querySelector(".tg-preview-head .settings-btn.save")!.textContent).toBe("Use for dark");

    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
    nord.click();
    await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
    host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();
    await vi.waitFor(() => expect(onDark).toHaveBeenCalledWith("nord"));
    expect(onLight).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("a slot keeps its own theme, a broken pack stays reachable, and the list keeps a tab stop", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([
    { id: "broken", name: "", version: "", author: "", description: "", problem: "theme.json is not valid JSON", json: "{" },
  ]);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: false,
      followsSystem: true,
      light: "nord", // a legacy mismatched slot: a dark theme in the light slot
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );

  const names = () => [...host.querySelectorAll(".tg-name")].map((n) => n.textContent ?? "");
  try {
    await vi.waitFor(() => expect(names()).toContain("Broken"));
    // the slot's theme is shown even though its tone does not fit, so a row keeps the keyboard stop
    await vi.waitFor(() => expect(names()).toContain("Nord"));
    const current = host.querySelector<HTMLElement>('.tg-row[tabindex="0"]');
    expect(current?.textContent).toContain("Nord");
    const lightSelect = host.querySelector<HTMLSelectElement>(".tg-slot select")!;
    expect(lightSelect.value).toBe("nord");
    expect([...lightSelect.options].map((o) => o.textContent)).toContain("Nord");
    expect(host.querySelector(".tg-remove")).not.toBeNull();

    host.querySelectorAll<HTMLButtonElement>(".tg-filter button")[1].click();
    await vi.waitFor(() => expect(names()).toContain("Broken"));
    await vi.waitFor(() => expect(host.querySelector<HTMLElement>('.tg-row[tabindex="0"]')?.textContent).toContain("Graphite"));
    expect(host.querySelector(".tg-remove")).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("with System on, the slot checks say which appearance they serve", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  loadSettings('{"themeFollowsSystem": true, "themeLight": "paper", "themeDark": "nord"}');
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "paper",
      glass: false,
      followsSystem: true,
      light: "paper",
      dark: "nord",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );
  const checkOf = (name: string) =>
    [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes(name))?.querySelector(".tg-check");
  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    // The desktop is light, so the light slot (Paper) is the applied theme.
    await vi.waitFor(() => expect(checkOf("Paper")).not.toBeNull());
    expect(checkOf("Paper")!.getAttribute("aria-label")).toBe("In use");

    // Editing the dark slot marks Nord for the dark desktop, distinguishable from the applied theme.
    [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Dark")!.click();
    await vi.waitFor(() => expect(checkOf("Nord")).not.toBeNull());
    expect(checkOf("Nord")!.getAttribute("aria-label")).toBe("In use when dark");
  } finally {
    root.unmount();
  }
});

test("Esc restores the applied theme even with System on", async () => {
  const lightPack = {
    ...pack,
    json: JSON.stringify({ id: "pack", name: "My Pack", extends: "paper", ui: { bg0: "#abcdef" } }),
  };
  vi.spyOn(backend, "themePacks").mockResolvedValue([lightPack]);
  loadSettings('{"themeFollowsSystem": true, "themeLight": "paper", "themeDark": "nord"}');
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "paper",
      glass: false,
      followsSystem: true,
      light: "paper",
      dark: "nord",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );
  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>(".tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#abcdef"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>(".tg-preview")!.style.getPropertyValue("--bg-0")).toBe(BUILTIN_THEMES.paper.ui.bg0),
    );
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    expect(paper.getAttribute("aria-selected")).toBe("true");
  } finally {
    root.unmount();
  }
});

test("the check marks the applied theme, a settings.json theme is not Built-in, and Use theme disarms when filtered out", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  loadSettings('{"theme": "nord", "themes": {"mine": {"extends": "paper"}}}');
  const { host, root } = render(); // the draft names nord, which is also the applied theme here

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
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.disabled).toBe(true),
    );
  } finally {
    root.unmount();
  }
});

// A real 1×1 PNG, so the preview's <img> decodes and stays (a broken one falls back to the horizon).
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("light and dark slots are choices, and a theme's picture fills the transparent preview", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "themeBackground").mockResolvedValue(PNG);
  const onLight = vi.fn();
  const onDark = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass: true,
      followsSystem: true,
      light: "paper",
      dark: "graphite",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight,
      onDark,
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-slot select").length).toBe(2));
    const [lightSlot, darkSlot] = host.querySelectorAll<HTMLSelectElement>(".tg-slot select");
    lightSlot.value = "paper";
    lightSlot.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onLight).toHaveBeenCalledWith("paper");
    darkSlot.value = "nord";
    darkSlot.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onDark).toHaveBeenCalledWith("nord");

    await vi.waitFor(() => expect(host.querySelector("img.tg-wallpaper")?.getAttribute("src")).toBe(PNG));

    const lightNames = [...lightSlot.options].map((o) => o.textContent);
    expect(lightNames).toContain("Paper");
    expect(lightNames).not.toContain("Nord");

    const choose = vi.spyOn(backend, "chooseThemeBackground").mockResolvedValue(false);
    const picture = [...host.querySelectorAll<HTMLButtonElement>(".settings-btn")].find((b) =>
      b.textContent?.includes("Picture"),
    )!;
    picture.click();
    await vi.waitFor(() => expect(choose).toHaveBeenCalledWith("paper"));
  } finally {
    root.unmount();
  }
});

test("the picture is read only when shown, and a broken one falls back to the horizon", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const bgSpy = vi.spyOn(backend, "themeBackground").mockResolvedValue("data:image/png;base64,AAAA");

  // Transparency off and the code tab showing: moving through the list reads no picture.
  const first = render();
  try {
    await vi.waitFor(() => expect(first.host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const rows = [...first.host.querySelectorAll<HTMLElement>(".tg-row")];
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(rows[1].getAttribute("aria-selected")).toBe("true"));
    expect(bgSpy).not.toHaveBeenCalled();
  } finally {
    first.root.unmount();
  }

  // Transparency on: the picture is read, and a non-decodable one falls back to the drawn horizon.
  const second = render(vi.fn(), vi.fn(), vi.fn(), true);
  try {
    await vi.waitFor(() => expect(bgSpy).toHaveBeenCalled());
    await vi.waitFor(() => {
      expect(second.host.querySelector("img.tg-wallpaper")).toBeNull(); // the broken picture did not stay
      expect(second.host.querySelector("svg.tg-wallpaper")).not.toBeNull(); // the horizon took over
    });
  } finally {
    second.root.unmount();
  }
});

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
import { applyIconPack, installIconPacks } from "../theme/iconPacks";
import { BUILTIN_THEMES } from "../theme/themes";
import { ThemeGallery } from "./ThemeGallery";

afterEach(() => {
  setThemePacks([]);
  installIconPacks([]);
  applyIconPack("");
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

const iconPackFile = {
  id: "glyphs",
  name: "Glyph Pack",
  version: "2.0.0",
  author: "Tester",
  description: "a test icon pack",
  problem: "",
  json: JSON.stringify({
    id: "glyphs",
    name: "Glyph Pack",
    version: "2.0.0",
    author: "Tester",
    description: "a test icon pack",
    file: { ts: ["\ue700", "#ff0000"], md: ["\ue701", "#00ff00"] },
    folder: { src: ["\ue702", "#85858b"] },
  }),
};

const otherIconPackFile = {
  id: "other",
  name: "Other Pack",
  version: "1.0.0",
  author: "Tester",
  description: "a second test icon pack",
  problem: "",
  json: JSON.stringify({
    id: "other",
    name: "Other Pack",
    file: { ts: ["\ue703", "#0000ff"] },
  }),
};

// The gallery renders after the current tick: the tab has to be waited for before it can be clicked.
const openTab = async (host: HTMLElement, id: string): Promise<void> => {
  const tab = await vi.waitFor(() => {
    const el = host.querySelector<HTMLButtonElement>(id);
    expect(el, `the tab ${id}`).not.toBeNull();
    return el!;
  });
  tab.click();
};

function render(
  onPick = vi.fn(),
  onRemoved = vi.fn(),
  extra: { followsSystem?: boolean; light?: string; dark?: string; iconPack?: string } = {},
) {
  const onFollow = vi.fn();
  const onPickIconPack = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      followsSystem: false,
      light: "paper",
      dark: "graphite",
      iconPack: "",
      onPick,
      onFollow,
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved,
      onPickIconPack,
      ...extra,
    }),
  );
  return { host, root, onPick, onRemoved, onFollow, onPickIconPack };
}

test("the gallery previews only its panel, moves with the arrows, and applies with Enter and Use theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick, onFollow } = render();

  try {
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"));
      expect(el, "pack row").toBeDefined();
      return el!;
    });
    expect(row.textContent).toContain("Tester · v1.0.0");

    // The preview paints only the panel; the window keeps its own theme.
    const windowBg = getComputedStyle(document.documentElement).getPropertyValue("--bg-0").trim();
    row.focus();
    await vi.waitFor(() => {
      const panel = host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!;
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
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("color-scheme")).toBe("light"),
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
    host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-head .settings-btn.save")!.click();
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
    await vi.waitFor(() => expect(host.querySelector<HTMLElement>("#tg-panel-icons")!.hidden).toBe(false));
    host.querySelectorAll<HTMLButtonElement>(".tg-kind button")[0].click();
    await vi.waitFor(() => expect(host.querySelector(".tg-filter")).not.toBeNull());

    // light and dark are separate lists; the switch hands Follow system to the form
    const again = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(again, "");
    again.dispatchEvent(new Event("input", { bubbles: true }));
    const light = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Light")!;
    light.click();
    await vi.waitFor(() =>
      expect([...host.querySelectorAll(".tg-name")].every((n) => (n.textContent ?? "").trim() !== "Graphite")).toBe(true),
    );
    await vi.waitFor(() => expect(host.textContent).toContain("Paper"));

    host.querySelector<HTMLButtonElement>(".tg-switch .set-switch")!.click();
    expect(onFollow).toHaveBeenCalledWith(true);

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
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#123456"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe(BUILTIN_THEMES.nord.ui.bg0),
    );
    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
    await vi.waitFor(() => expect(document.activeElement).toBe(nord));
    expect(nord.getAttribute("aria-selected")).toBe("true");
  } finally {
    root.unmount();
  }
});

test("Esc reveals the applied row even when a tone filter hid it", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  loadSettings('{"theme": "nord"}');
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const light = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Light")!;
    light.click();
    await vi.waitFor(() =>
      expect([...host.querySelectorAll(".tg-row")].some((r) => r.textContent?.includes("Nord"))).toBe(false),
    );
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    paper.focus();
    await userEvent.keyboard("{Escape}");

    await vi.waitFor(() => {
      const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
      expect(nord.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(nord);
    });
    // The tone filter is back to All, so the revealed row is the one that stays.
    const all = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "All")!;
    expect(all.getAttribute("aria-pressed")).toBe("true");
  } finally {
    root.unmount();
  }
});

test("Esc in system mode selects the desktop's slot, not the applied theme's tone", async () => {
  const media = vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true, // a dark desktop, so the dark slot is active
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as MediaQueryList);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  loadSettings('{"themeFollowsSystem": true, "themeLight": "nord", "themeDark": "paper"}');
  const { host, root } = render(vi.fn(), vi.fn(), { followsSystem: true, light: "nord", dark: "paper" });

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    // Edit the light slot, which holds the dark theme Nord, while the active dark slot holds the light theme Paper.
    const light = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Light")!;
    light.click();
    const nord = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"));
      expect(el, "nord row").toBeDefined();
      return el!;
    });
    nord.focus();
    await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => {
      const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
      expect(paper.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(paper);
    });
    const dark = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Dark")!;
    expect(dark.getAttribute("aria-pressed")).toBe("true");
  } finally {
    media.mockRestore();
    root.unmount();
  }
});

test("removing a pack calls the backend, drops the row and tells the page", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([pack]).mockResolvedValue([]);
  const remove = vi.spyOn(backend, "removeThemePack").mockResolvedValue();
  const { host, root, onRemoved } = render();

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
});

test("a pack folder named like a built-in keeps the built-in usable and says why the folder was skipped", async () => {
  const impostor = {
    id: "nord",
    name: "Impostor",
    version: "",
    author: "",
    description: "",
    problem: "",
    json: JSON.stringify({ id: "nord", extends: "paper" }),
  };
  vi.spyOn(backend, "themePacks").mockResolvedValue([impostor]);
  const { host, root, onPick } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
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
  const { host, root } = render();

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
  const { host, root, onRemoved } = render();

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
  const { host, root, onPick } = render();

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
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    loadSettings('{"themes": {"fresh": {"extends": "nord"}}}');
    // The parent rerenders with the same props; the list must be derived, not memoized on packs.
    root.render(
      createElement(ThemeGallery, {
        value: "nord",
        followsSystem: false,
        light: "paper",
        dark: "graphite",
        iconPack: "",
        onPick: () => {},
        onFollow: () => {},
        onLight: () => {},
        onDark: () => {},
        onRemoved: () => {},
        onPickIconPack: () => {},
      }),
    );
    await vi.waitFor(() => expect([...host.querySelectorAll(".tg-name")].map((e) => e.textContent)).toContain("Fresh"));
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
      expect(host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-head .settings-btn.save")!.disabled).toBe(true),
    );
  } finally {
    root.unmount();
  }
});

test("appearance controls use settings rows and the preview keeps workbench geometry", async () => {
  await page.viewport(1280, 900);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "width:1080px;height:720px;display:flex";
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      followsSystem: true,
      light: "paper",
      dark: "graphite",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    expect(host.querySelectorAll(".tg-options .set-row")).toHaveLength(1);
    expect(host.querySelector(".tg-side .tg-filter")).not.toBeNull();
    // the desktop is light here, so the light slot is the one being edited
    expect(host.querySelector("#tg-panel-themes .tg-preview-head h2")!.textContent).toBe("Paper");
    expect(host.querySelector("#tg-panel-themes .tg-preview-head .settings-btn.save")!.textContent).toBe("Use for light");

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
    await vi.waitFor(() => expect(host.querySelector(".tg-photo")).not.toBeNull());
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
      followsSystem: true,
      light: "paper",
      dark: "graphite",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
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
  const onLight = vi.fn();
  const onDark = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "paper",
      followsSystem: true,
      light: "paper",
      dark: "nord",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight,
      onDark,
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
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
    expect(host.querySelector("#tg-panel-themes .tg-preview-head .settings-btn.save")!.textContent).toBe("Use for light");

    chips()[1].click();
    await vi.waitFor(() => expect(names()).toContain("Graphite"));
    expect(names()).not.toContain("Paper");
    expect(host.querySelector("#tg-panel-themes .tg-preview-head .settings-btn.save")!.textContent).toBe("Use for dark");

    const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
    nord.click();
    await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
    host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-head .settings-btn.save")!.click();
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
      followsSystem: true,
      light: "nord", // a legacy mismatched slot: a dark theme in the light slot
      dark: "graphite",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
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
      followsSystem: true,
      light: "paper",
      dark: "nord",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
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
      followsSystem: true,
      light: "paper",
      dark: "nord",
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
    }),
  );
  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"))!;
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#abcdef"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe(BUILTIN_THEMES.paper.ui.bg0),
    );
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    expect(paper.getAttribute("aria-selected")).toBe("true");
  } finally {
    root.unmount();
  }
});

test("a narrow gallery stacks the list above the preview and keeps the tabs reachable", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  await page.viewport(800, 900); // the settings window width where both responsive rules used to apply
  const { host, root } = render();
  host.style.width = "500px";

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(5));
    const side = host.querySelector<HTMLElement>(".tg-side")!;
    const main = host.querySelector<HTMLElement>(".tg-main")!;
    await vi.waitFor(() => {
      const s = side.getBoundingClientRect();
      const m = main.getBoundingClientRect();
      expect(m.top).toBeGreaterThanOrEqual(s.bottom - 1);
    });
    const tabs = host.querySelector<HTMLElement>(".tg-tabs")!;
    expect(getComputedStyle(tabs).overflowX).toBe("auto");

    // A tab that does not fit is still a real click target, not clipped away.
    const readme = [...host.querySelectorAll<HTMLButtonElement>(".tg-tab")].find((b) => b.textContent?.includes("README.md"))!;
    await userEvent.click(readme);
    expect(readme.getAttribute("aria-selected")).toBe("true");
  } finally {
    await page.viewport(1280, 900);
    root.unmount();
  }
});

test("the pack tabs move with the arrow keys and announce their panel", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector("#tg-tab-themes")).not.toBeNull());
    const themes = host.querySelector<HTMLButtonElement>("#tg-tab-themes")!;
    themes.focus();
    await userEvent.keyboard("{ArrowRight}");
    const icons = host.querySelector<HTMLButtonElement>("#tg-tab-icons")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(icons));
    expect(icons.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector<HTMLElement>("#tg-panel-icons")!.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>("#tg-panel-themes")!.hidden).toBe(true);

    await userEvent.keyboard("{ArrowLeft}");
    await vi.waitFor(() => expect(document.activeElement).toBe(themes));
    expect(host.querySelector<HTMLElement>("#tg-panel-themes")!.hidden).toBe(false);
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

    // Filter the selected row away: Use theme must not stay armed, but the first visible result stays reachable.
    const search = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "paper");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-head .settings-btn.save")!.disabled).toBe(true),
    );
    const paper = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Paper"))!;
    expect(paper.tabIndex).toBe(0);
  } finally {
    root.unmount();
  }
});

test("the icons tab lists the built-in glyphs and the installed packs, and picking one reports it", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile]);
  const { host, root, onPickIconPack } = render();

  try {
    await openTab(host, "#tg-tab-icons");
    const rows = () => [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")];
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0].textContent).toContain("Default (built-in)");
    expect(rows()[1].textContent).toContain("Glyph Pack");
    expect(rows()[1].textContent).toContain("a test icon pack");
    expect(host.querySelector(".tg-count")!.textContent).toBe("1 icon packs installed");

    // The check marks the pack settings.json names; nothing is applied here, so it sits on the built-in row.
    expect(rows()[0].querySelector(".tg-check")).not.toBeNull();
    expect(rows()[1].querySelector(".tg-check")).toBeNull();

    rows()[1].click();
    await vi.waitFor(() => expect(rows()[1].getAttribute("aria-selected")).toBe("true"));
    host.querySelector<HTMLButtonElement>("#tg-panel-icons .tg-preview-head .settings-btn.save")!.click();
    expect(onPickIconPack).toHaveBeenCalledWith("glyphs");

    // Arrows move the selection and Enter applies the focused row.
    rows()[1].focus();
    await userEvent.keyboard("{ArrowUp}");
    await vi.waitFor(() => expect(rows()[0].getAttribute("aria-selected")).toBe("true"));
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(rows()[1].getAttribute("aria-selected")).toBe("true"));
    await userEvent.keyboard("{Enter}");
    expect(onPickIconPack).toHaveBeenLastCalledWith("glyphs");

    // The editor's own glyphs cannot be deleted; an installed pack offers its trash button.
    expect(rows()[0].querySelector(".tg-remove")).toBeNull();
    expect(rows()[1].querySelector(".tg-remove")).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("a broken icon pack is listed with its problem and cannot be used", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([
    { id: "broken", name: "", version: "", author: "", description: "", problem: "icons.json is not valid JSON", json: "{" },
  ]);
  const { host, root, onPickIconPack } = render();

  try {
    await openTab(host, "#tg-tab-icons");
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-icons .tg-problem")).not.toBeNull());
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("broken"),
      );
      expect(el, "broken row").toBeDefined();
      return el!;
    });
    expect(row.querySelector(".tg-problem")!.textContent).toContain("not valid JSON");
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("#tg-panel-icons .tg-preview-head .settings-btn.save")!.disabled).toBe(true),
    );
    await userEvent.keyboard("{Enter}");
    expect(onPickIconPack).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("the icon preview follows the selected pack and draws its glyph in the tree and the tabs", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile]);
  const { host, root } = render();

  try {
    await openTab(host, "#tg-tab-icons");
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("Glyph Pack"),
      );
      expect(el, "pack row").toBeDefined();
      return el!;
    });
    row.click();
    const entry = () =>
      [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-entry")].find((r) => r.textContent?.includes("main.ts"))!;
    const tab = () =>
      [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-tab")].find((b) => b.textContent?.includes("main.ts"))!;
    await vi.waitFor(() => expect(entry().querySelector(".tg-glyph")!.textContent).toBe("\ue700"));
    expect(tab().querySelector(".tg-glyph")!.textContent).toBe("\ue700");

    // The built-in row brings the editor's own glyph for the same file back.
    const builtin = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
      r.textContent?.includes("Default (built-in)"),
    )!;
    builtin.click();
    await vi.waitFor(() => expect(entry().querySelector(".tg-glyph")!.textContent).toBe("\ue628"));
  } finally {
    root.unmount();
  }
});

test("the themes preview keeps the applied pack while an icon selection only previews in its own tab", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile, otherIconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), { iconPack: "glyphs" });

  const glyph = (panel: string) =>
    [...host.querySelectorAll<HTMLElement>(`#tg-panel-${panel} .tg-entry`)]
      .find((r) => r.textContent?.includes("main.ts"))!
      .querySelector(".tg-glyph")!.textContent;

  try {
    await vi.waitFor(() => expect(glyph("themes")).toBe("\ue700"));

    await openTab(host, "#tg-tab-icons");
    const other = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("Other Pack"),
      );
      expect(el, "other row").toBeDefined();
      return el!;
    });
    other.click();
    await vi.waitFor(() => expect(glyph("icons")).toBe("\ue703"));

    // The themes tab still previews the pack settings.json names, not the one selected next door.
    await openTab(host, "#tg-tab-themes");
    await vi.waitFor(() => expect(glyph("themes")).toBe("\ue700"));
  } finally {
    root.unmount();
  }
});

test("removing an icon pack calls the backend, drops the row and lists the rest again", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValueOnce([iconPackFile]).mockResolvedValue([]);
  const remove = vi.spyOn(backend, "removeIconPack").mockResolvedValue();
  const { host, root } = render();

  const confirmBar = () =>
    vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>("#tg-panel-icons .tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });

  try {
    await openTab(host, "#tg-tab-icons");
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-icons .tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>("#tg-panel-icons .tg-remove")!.click();
    // Deleting a hand-built pack is permanent, so a confirmation comes first and nothing is deleted yet.
    [...(await confirmBar()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cancel")!.click();
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-icons .tg-confirm")).toBeNull());
    expect(remove).not.toHaveBeenCalled();

    host.querySelector<HTMLButtonElement>("#tg-panel-icons .tg-remove")!.click();
    [...(await confirmBar()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("glyphs"));
    await vi.waitFor(() => expect(host.querySelectorAll("#tg-panel-icons .tg-row")).toHaveLength(1));
    expect(host.textContent).not.toContain("Glyph Pack");
  } finally {
    root.unmount();
  }
});

import { page } from "vitest/browser";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
// Production evaluates ThemeGallery's stylesheet before SettingsPage's own controls.
import "../themeGallery.css";
import "../settingsPage.css";
import { backend } from "../../core/backend";
import { loadSettings, setThemePacks } from "../../core/settings";
import { applyIconPack, activeIconPack, installIconPacks } from "../../theme/iconPacks";
import { BUILTIN_THEMES } from "../../theme/themes";
import { ThemeGallery } from "../ThemeGallery";

beforeEach(() => {
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, themes: [], icons: [], languages: [], plugins: [] });
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
});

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
    file: {
      ts: ["\ue700", "#ff0000"],
      md: ["\ue701", "#00ff00"],
      png: ["\ue70b", "#aaaaaa"],
      json: ["\ue70c", "#bbbbbb"],
      go: ["\ue704", "#00ffff"],
      rs: ["\ue705", "#ff8800"],
      py: ["\ue706", "#ffff00"],
      c: ["\ue707", "#8800ff"],
      js: ["\ue708", "#ff00ff"],
      tsx: ["\ue70d", "#cccccc"],
      css: ["\ue70e", "#dddddd"],
      cpp: ["\ue70f", "#eeeeee"],
      sh: ["\ue710", "#999999"],
    },
    folder: {
      src: ["\ue702", "#85858b"],
      handler: ["\ue709", "#118811"],
      repository: ["\ue70a", "#881188"],
      service: ["\ue711", "#118822"],
      models: ["\ue712", "#118833"],
      routes: ["\ue713", "#118844"],
      components: ["\ue714", "#118855"],
      tests: ["\ue715", "#118866"],
      scripts: ["\ue716", "#118877"],
      docs: ["\ue717", "#118888"],
    },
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

const dragonTheme = {
  id: "kanagawa-dragon",
  name: "Kanagawa Dragon",
  version: "1.0.0",
  author: "Mirac61",
  description: "Kanagawa's darker variant",
  problem: "",
  json: JSON.stringify({ id: "kanagawa-dragon", name: "Kanagawa Dragon", extends: "kanagawa" }),
};
const dragonIconPack = {
  id: "kanagawa-dragon",
  name: "Kanagawa Dragon Icons",
  version: "1.0.0",
  author: "Mirac61",
  description: "The Kanagawa Dragon palette on Nerd Font glyphs",
  problem: "",
  json: JSON.stringify({
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon Icons",
    file: { ts: ["\ue700", "#7e9cd8"] },
    folder: { src: ["\ue702", "#7e9cd8"] },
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
  onGlass = vi.fn(),
  glass = false,
  extra: { value?: string; followsSystem?: boolean; light?: string; dark?: string; iconPack?: string } = {},
) {
  const onFollow = vi.fn();
  const onLight = vi.fn();
  const onDark = vi.fn();
  const onPickIconPack = vi.fn();
  const onPickThemeAndIcons = vi.fn();
  const onRemove = vi.fn(async () => true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(ThemeGallery, {
      value: "nord",
      glass,
      followsSystem: false,
      light: "paper",
      dark: "graphite",
      iconPack: "",
      onPick,
      onGlass,
      onFollow,
      onLight,
      onDark,
      onRemove,
      onRemoved,
      onPickIconPack,
      onPickThemeAndIcons,
      ...extra,
    }),
  );
  return { host, root, onPick, onRemoved, onGlass, onFollow, onLight, onDark, onRemove, onPickIconPack, onPickThemeAndIcons };
}

test("the gallery previews only its panel, moves with the arrows, and applies with Enter and Use theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root, onPick, onGlass, onFollow } = render();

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
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("color-scheme")).toBe(
        "light",
      ),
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

    const switches = host.querySelectorAll<HTMLButtonElement>(".tg-switch .set-switch");
    switches[0].click();
    expect(onFollow).toHaveBeenCalledWith(true);
    switches[1].click(); // the transparency switch hands glass to the form
    expect(onGlass).toHaveBeenCalledWith(true);

    // the editor's highlight rules are mounted so the sample is coloured in this window too
    expect(document.head.querySelector('style[data-ayaz="theme-preview-syntax"]')).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("a matching icon pack is an explicit companion, while Use theme stays theme-only", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([dragonTheme]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([dragonIconPack]);
  const { host, root, onPick, onPickIconPack, onPickThemeAndIcons } = render();

  const pairButton = () => host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-use-pair") ?? undefined;
  try {
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Kanagawa Dragon"));
      expect(el, "Kanagawa Dragon theme row").toBeDefined();
      return el!;
    });
    expect(pairButton(), "Nord has no matching installed icon pack").toBeUndefined();

    row.click();
    const pair = await vi.waitFor(() => {
      const el = pairButton();
      expect(el, "matching pack action").toBeDefined();
      return el!;
    });
    expect(pair.textContent).toBe("Use theme + icons everywhere");
    expect(pair.getAttribute("aria-label")).toBe("Use Kanagawa Dragon and Kanagawa Dragon Icons everywhere");
    expect(host.querySelector(".tg-icon-match")!.textContent).toContain("Kanagawa Dragon Icons");
    expect(onPick).not.toHaveBeenCalled();
    expect(onPickIconPack, "previewing must not apply the icon pack").not.toHaveBeenCalled();
    expect(onPickThemeAndIcons).not.toHaveBeenCalled();

    pair.click();
    expect(onPick, "the pair has its own atomic callback").not.toHaveBeenCalled();
    expect(onPickIconPack, "the pair must not start a second icon write").not.toHaveBeenCalled();
    expect(onPickThemeAndIcons).toHaveBeenCalledWith("kanagawa-dragon");

    onPick.mockClear();
    onPickIconPack.mockClear();
    onPickThemeAndIcons.mockClear();
    host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-actions .settings-btn.save")!.click();
    expect(onPick).toHaveBeenCalledWith("kanagawa-dragon");
    expect(onPickIconPack, "the ordinary theme action must not change icons").not.toHaveBeenCalled();
    expect(onPickThemeAndIcons, "the ordinary theme action stays theme-only").not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("Follow system pairs the current slot with global icons and keeps the slot-only action", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([dragonTheme]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([dragonIconPack]);
  const { host, root, onPick, onLight, onDark, onPickIconPack, onPickThemeAndIcons } = render(vi.fn(), vi.fn(), vi.fn(), false, {
    value: "kanagawa-dragon",
    followsSystem: true,
    light: "kanagawa-dragon",
    dark: "kanagawa-dragon",
    iconPack: "",
  });
  const pair = (slot: string) =>
    vi.waitFor(() => {
      const el = host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-use-pair");
      expect(el, `${slot} pair action`).not.toBeNull();
      expect(el!.textContent).toBe(`Use for ${slot} + icons everywhere`);
      return el!;
    });
  const slotChip = (label: string) =>
    vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === label);
      expect(el, `${label} slot chip`).toBeDefined();
      return el!;
    });

  try {
    (await slotChip("Light")).click();
    const lightPair = await pair("light");
    await vi.waitFor(() => expect(host.querySelector(".tg-icon-match")?.textContent).toContain("used in light and dark mode"));
    lightPair.click();
    expect(onPickThemeAndIcons).toHaveBeenCalledWith("kanagawa-dragon", "light");
    expect(onLight, "the atomic callback fills the slot itself").not.toHaveBeenCalled();
    expect(onPickIconPack, "the atomic callback also writes the icons").not.toHaveBeenCalled();

    onPickThemeAndIcons.mockClear();
    (await slotChip("Dark")).click();
    const darkPair = await pair("dark");
    darkPair.click();
    expect(onPickThemeAndIcons).toHaveBeenCalledWith("kanagawa-dragon", "dark");
    expect(onDark, "the dark pair must not start a separate slot write").not.toHaveBeenCalled();
    expect(onPickIconPack).not.toHaveBeenCalled();

    onPickThemeAndIcons.mockClear();
    const useDark = await vi.waitFor(() => {
      const el = host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-actions .settings-btn.save");
      expect(el?.textContent).toBe("Use for dark");
      return el!;
    });
    useDark.click();
    expect(onDark).toHaveBeenCalledWith("kanagawa-dragon");
    expect(onPickThemeAndIcons, "Use for dark stays theme-only").not.toHaveBeenCalled();
    expect(onPickIconPack).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("the pair action hides for active icons and settings-only themes", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([dragonTheme]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([dragonIconPack]);
  const scenarios = [
    {
      name: "icon pack already active",
      settings: "",
      extra: { value: "kanagawa-dragon", iconPack: "kanagawa-dragon" },
    },
    {
      name: "settings.json theme with a coinciding id",
      settings: '{"themes":{"kanagawa-dragon":{"extends":"kanagawa"}}}',
      extra: { value: "kanagawa-dragon", iconPack: "" },
    },
  ];

  for (const scenario of scenarios) {
    loadSettings(scenario.settings);
    const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, scenario.extra);
    try {
      await vi.waitFor(() =>
        expect(host.querySelector("#tg-panel-themes .tg-preview-copy h2")!.textContent).toBe("Kanagawa Dragon"),
      );
      expect(host.querySelector(".tg-use-pair"), scenario.name).toBeNull();
    } finally {
      root.unmount();
    }
  }
});

test("Esc restores the selection and the preview to the applied theme", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  loadSettings('{"theme": "nord"}');
  const { host, root } = render();

  try {
    // The built-ins render before the pack list arrives, so wait for the pack's own row, not for "enough rows".
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"));
      expect(el, "pack row").toBeDefined();
      return el!;
    });
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#123456"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe(
        BUILTIN_THEMES.nord.ui.bg0,
      ),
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
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, { followsSystem: true, light: "nord", dark: "paper" });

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
      iconPack: "",
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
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
  // Answers late, as a loaded runner does: the built-in rows are on screen before the note.
  vi.spyOn(backend, "themePacks").mockImplementation(() => new Promise((done) => setTimeout(done, 100, [impostor])));
  const { host, root, onPick } = render();

  try {
    const nord = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"));
      expect(el?.querySelector(".tg-note"), "the skipped-folder note").toBeTruthy();
      return el!;
    });
    expect(nord.className).not.toContain("broken");
    expect(nord.textContent).toContain("built-in theme");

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
  const { host, root, onRemove } = render();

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
    expect(onRemove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("still extends");
  } finally {
    root.unmount();
  }
});

test("a removal completes even when the refreshed pack list fails", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([pack]).mockRejectedValueOnce(new Error("listing failed"));
  const { host, root, onRemoved, onRemove } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-remove")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".tg-remove")!.click();
    const bar = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".tg-confirm");
      expect(el).not.toBeNull();
      return el!;
    });
    [...bar.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith("pack"));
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
        glass: false,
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
        onPickThemeAndIcons: () => {},
        onGlass: vi.fn(),
        onRemove: vi.fn(async () => true),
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

test("transparent paints no picture of its own behind the preview", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), true);
  try {
    // The app sample is there, but no drawn horizon and no image: only a stored picture may sit behind the glass.
    await vi.waitFor(() => expect(host.querySelector(".tg-app")).not.toBeNull());
    expect(host.querySelector(".tg-wallpaper")).toBeNull();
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
      iconPack: "",
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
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
  const removeBg = vi.spyOn(backend, "removeThemeBackground").mockResolvedValue();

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
      expect(second.host.querySelector(".tg-wallpaper")).toBeNull(); // the broken picture did not stay, nothing replaces it
    });
    expect(second.host.querySelector('button[aria-label="Remove the picture"]')).not.toBeNull();

    // The preview.png sample uses the same stored image and must retain the remove action after decode failure too.
    const previewTab = [...second.host.querySelectorAll<HTMLButtonElement>(".tg-tab")].find((tab) =>
      tab.textContent?.includes("preview.png"),
    )!;
    previewTab.click();
    await vi.waitFor(() => expect(second.host.querySelector(".tg-photo img")).toBeNull());
    const remove = second.host.querySelector<HTMLButtonElement>('button[aria-label="Remove the picture"]');
    expect(remove).not.toBeNull();
    remove!.click();
    await vi.waitFor(() => expect(removeBg).toHaveBeenCalledWith("nord"));
    await vi.waitFor(() => expect(second.host.querySelector('button[aria-label="Remove the picture"]')).toBeNull());
  } finally {
    second.root.unmount();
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
      iconPack: "",
      onPick: vi.fn(),
      onGlass: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemove: vi.fn(async () => true),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
    }),
  );

  try {
    await vi.waitFor(() => expect(host.querySelectorAll(".tg-row").length).toBeGreaterThan(0));
    expect(host.querySelectorAll(".tg-options .set-row")).toHaveLength(2);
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
    // Without a stored picture the tab stays empty: nothing is drawn behind the app.
    await vi.waitFor(() => expect(host.querySelector(".tg-photo")?.textContent).toContain("PNG"));
    expect(host.querySelector(".tg-photo img")).toBeNull();
  } finally {
    root.unmount();
  }
});

test("the preview tree mirrors sidebar disclosure rows, depth guides and file selection", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render();

  try {
    const tree = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>("#tg-panel-themes .tg-tree.tree[role='tree']");
      expect(el).not.toBeNull();
      return el!;
    });
    const rows = [...tree.querySelectorAll<HTMLElement>(".tree-row")];
    const row = (name: string) => rows.find((r) => r.querySelector(".tree-name")?.textContent === name)!;
    expect(rows).toHaveLength(24);
    const folders = rows.filter((r) => r.getAttribute("aria-expanded") === "true");
    expect(folders).toHaveLength(10);
    for (const folder of folders) {
      expect(folder.querySelector(".tree-chevron")!.textContent).toBe("\uf47c");
    }

    expect(row("src").style.paddingLeft).toBe("8px");
    expect(row("main.ts").style.paddingLeft).toBe("24px");
    expect(row("App.tsx").style.paddingLeft).toBe("40px");
    expect(row("App.tsx").style.getPropertyValue("--depth")).toBe("2");
    expect(row("main.ts").getAttribute("aria-expanded")).toBeNull();
    expect(row("main.ts").querySelector(".tree-chevron")!.textContent).toBe("");
    expect(row("main.ts").getAttribute("aria-selected")).toBe("true");
    expect(row("main.ts").classList.contains("cursor")).toBe(true);
    expect(getComputedStyle(row("App.tsx")).position).toBe("absolute");
    expect(getComputedStyle(row("App.tsx")).backgroundImage).toContain("repeating-linear-gradient");

    const readme = [...host.querySelectorAll<HTMLButtonElement>("#tg-panel-themes .tg-tab")].find((b) =>
      b.textContent?.includes("README.md"),
    )!;
    readme.click();
    await vi.waitFor(() => expect(row("README.md").getAttribute("aria-selected")).toBe("true"));
    expect(row("main.ts").getAttribute("aria-selected")).toBe("false");
  } finally {
    root.unmount();
  }
});

test("the preview tree collapses folders and opens files in active tabs", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render();
  host.style.cssText = "width:900px;height:500px;display:flex";

  try {
    const tree = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>("#tg-panel-themes .tg-tree");
      expect(el).not.toBeNull();
      return el!;
    });
    const rows = () => [...tree.querySelectorAll<HTMLElement>(".tree-row")];
    const row = (name: string) => rows().find((r) => r.querySelector(".tree-name")?.textContent === name);
    const tab = (name: string) =>
      [...host.querySelectorAll<HTMLButtonElement>("#tg-panel-themes .tg-tab")].find((b) => b.textContent?.endsWith(name));

    expect(rows()).toHaveLength(24);
    expect(tree.scrollHeight).toBeGreaterThan(tree.clientHeight);
    expect(row("handler")!.querySelector(".tg-glyph")!.textContent).toBe("\ue5fe");

    row("handler")!.click();
    await vi.waitFor(() => expect(row("handler")!.getAttribute("aria-expanded")).toBe("false"));
    expect(rows()).toHaveLength(23);
    expect(row("handler.go")).toBeUndefined();
    expect(row("handler")!.querySelector(".tree-chevron")!.textContent).toBe("\uf460");
    expect(row("handler")!.querySelector(".tg-glyph")!.textContent).toBe("\ue5ff");

    row("handler")!.click();
    await vi.waitFor(() => expect(row("handler")!.getAttribute("aria-expanded")).toBe("true"));
    expect(rows()).toHaveLength(24);
    expect(row("handler.go")).toBeDefined();
    expect(row("handler")!.querySelector(".tree-chevron")!.textContent).toBe("\uf47c");
    expect(row("handler")!.querySelector(".tg-glyph")!.textContent).toBe("\ue5fe");

    row("handler.go")!.click();
    await vi.waitFor(() => expect(tab("handler.go")?.getAttribute("aria-selected")).toBe("true"));
    const tabs = host.querySelector<HTMLElement>("#tg-panel-themes .tg-tabs")!;
    // The browser rounds scrollIntoView to a whole device pixel, so a fractional layout may leave well under a pixel
    // of the selected tab outside the box.
    const subpixel = 1;
    await vi.waitFor(() => {
      const viewport = tabs.getBoundingClientRect();
      const active = tab("handler.go")!.getBoundingClientRect();
      expect(tabs.scrollWidth).toBeGreaterThan(tabs.clientWidth);
      expect(active.left).toBeGreaterThanOrEqual(viewport.left - subpixel);
      expect(active.right).toBeLessThanOrEqual(viewport.right + subpixel);
    });
    expect(host.querySelectorAll("#tg-panel-themes .tg-tab")).toHaveLength(4);
    expect(row("handler.go")!.getAttribute("aria-selected")).toBe("true");
    expect(row("main.ts")!.getAttribute("aria-selected")).toBe("false");
    expect(tab("main.ts")!.getAttribute("aria-selected")).toBe("false");
    expect(host.querySelector("#tg-panel-themes .tg-statusbar")!.textContent).toContain("handler.go");
    expect(host.querySelector("#tg-panel-themes .tg-code")).not.toBeNull();

    // Opening an already listed file activates its tab instead of adding a duplicate.
    row("handler.go")!.click();
    await vi.waitFor(() => expect(host.querySelectorAll("#tg-panel-themes .tg-tab")).toHaveLength(4));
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
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
      onGlass: vi.fn(),
      onRemove: vi.fn(async () => true),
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
      glass: false,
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
      onPickThemeAndIcons: vi.fn(),
      onGlass: vi.fn(),
      onRemove: vi.fn(async () => true),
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
      glass: false,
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
      onPickThemeAndIcons: vi.fn(),
      onGlass: vi.fn(),
      onRemove: vi.fn(async () => true),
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
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
      onGlass: vi.fn(),
      onRemove: vi.fn(async () => true),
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
      iconPack: "",
      onPick: vi.fn(),
      onFollow: vi.fn(),
      onLight: vi.fn(),
      onDark: vi.fn(),
      onRemoved: vi.fn(),
      onPickIconPack: vi.fn(),
      onPickThemeAndIcons: vi.fn(),
      onGlass: vi.fn(),
      onRemove: vi.fn(async () => true),
    }),
  );
  try {
    // The pack list arrives after the built-ins; wait for its row before using it.
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("My Pack"));
      expect(el, "pack row").toBeDefined();
      return el!;
    });
    row.focus();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe("#abcdef"),
    );

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("#tg-panel-themes .tg-preview")!.style.getPropertyValue("--bg-0")).toBe(
        BUILTIN_THEMES.paper.ui.bg0,
      ),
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

test("the mixed icon preview draws packed glyphs for many files and folders, with built-in fallbacks", async () => {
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
    const entry = (name: string) =>
      [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-entry")].find((r) => r.textContent?.endsWith(name))!;
    const glyph = (name: string) => entry(name).querySelector(".tg-glyph")!.textContent;
    const tab = () =>
      [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-tab")].find((b) => b.textContent?.includes("main.ts"))!;

    row.click();
    await vi.waitFor(() => {
      const packed = {
        "main.ts": "\ue700",
        "README.md": "\ue701",
        "preview.png": "\ue70b",
        "package.json": "\ue70c",
        "handler.go": "\ue704",
        "repository.rs": "\ue705",
        "service.py": "\ue706",
        "native.c": "\ue707",
        "router.js": "\ue708",
        "App.tsx": "\ue70d",
        "styles.css": "\ue70e",
        "example.cpp": "\ue70f",
        "build.sh": "\ue710",
        src: "\ue702",
        handler: "\ue709",
        repository: "\ue70a",
        service: "\ue711",
        models: "\ue712",
        routes: "\ue713",
        components: "\ue714",
        tests: "\ue715",
        scripts: "\ue716",
        docs: "\ue717",
      };
      for (const [name, icon] of Object.entries(packed)) {
        expect(glyph(name), name).toBe(icon);
      }
    });
    expect(tab().querySelector(".tg-glyph")!.textContent).toBe("\ue700");
    expect(getComputedStyle(host.querySelector("#tg-panel-icons .tg-tree")!).overflowY).toBe("auto");

    // The built-in row brings the editor's own glyphs back, not just their colours.
    const builtin = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
      r.textContent?.includes("Default (built-in)"),
    )!;
    builtin.click();
    await vi.waitFor(() => {
      expect(glyph("main.ts")).toBe("\ue628");
      expect(glyph("handler.go")).toBe("\ue65e");
      expect(glyph("handler")).toBe("\ue5fe");
    });
  } finally {
    root.unmount();
  }
});

test("the themes preview keeps the applied pack while an icon selection only previews in its own tab", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile, otherIconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, { iconPack: "glyphs" });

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

test("removing the icon pack in use writes the built-ins back, and Esc cancels the removal", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValueOnce([iconPackFile]).mockResolvedValue([]);
  const remove = vi.spyOn(backend, "removeIconPack").mockResolvedValue();
  const { host, root, onPickIconPack } = render(vi.fn(), vi.fn(), vi.fn(), false, { iconPack: "glyphs" });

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
    await confirmBar();
    await userEvent.keyboard("{Escape}"); // Esc cancels without touching the backend
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-icons .tg-confirm")).toBeNull());
    expect(document.activeElement).toBe(host.querySelector("#tg-panel-icons .tg-list"));
    expect(remove).not.toHaveBeenCalled();

    host.querySelector<HTMLButtonElement>("#tg-panel-icons .tg-remove")!.click();
    [...(await confirmBar()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Remove")!.click();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("glyphs"));
    await vi.waitFor(() => expect(host.querySelectorAll("#tg-panel-icons .tg-row")).toHaveLength(1));
    expect(host.textContent).not.toContain("Glyph Pack");
    // The pack was in use: settings.json must not keep a dead id after the folder is gone.
    expect(onPickIconPack).toHaveBeenCalledWith("");
  } finally {
    root.unmount();
  }
});

test("a pack the frontend rejects is listed with its problem and cannot be used", async () => {
  const invalid = {
    id: "bad",
    name: "Bad Pack",
    version: "1.0.0",
    author: "Tester",
    description: "",
    problem: "", // Go only checks the JSON, so its verdict is healthy
    json: JSON.stringify({ id: "bad", file: { ts: ["x", "not-a-color"] } }),
  };
  vi.spyOn(backend, "iconPacks").mockResolvedValue([invalid]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root, onPickIconPack } = render();

  try {
    await openTab(host, "#tg-tab-icons");
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("Bad Pack"),
      );
      expect(el, "bad pack row").toBeDefined();
      return el!;
    });
    expect(row.textContent).toContain("the color must be a color");
    expect(row.querySelector(".tg-problem")).not.toBeNull();

    row.click();
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("#tg-panel-icons .settings-btn.save")!.disabled).toBe(true),
    );
    await userEvent.keyboard("{Enter}");
    expect(onPickIconPack).not.toHaveBeenCalled();
  } finally {
    root.unmount();
  }
});

test("the configured pack is selected once the icon list arrives", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, { iconPack: "glyphs" });

  const row = (name: string) =>
    [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) => r.textContent?.includes(name));
  try {
    await openTab(host, "#tg-tab-icons");
    await vi.waitFor(() => expect(row("Glyph Pack")).toBeDefined());
    expect(row("Glyph Pack")!.getAttribute("aria-selected")).toBe("true");
    expect(row("Default (built-in)")!.getAttribute("aria-selected")).toBe("false");
    expect(host.querySelector<HTMLButtonElement>("#tg-panel-icons .settings-btn.save")!.disabled).toBe(false);
  } finally {
    root.unmount();
  }
});

test("leaving the gallery puts the configured pack back in use", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile, otherIconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, { iconPack: "glyphs" });

  try {
    await openTab(host, "#tg-tab-icons");
    const other = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("Other Pack"),
      );
      expect(el, "other row").toBeDefined();
      return el!;
    });
    other.click();
    await vi.waitFor(() => expect(activeIconPack()?.id).toBe("other"));

    root.unmount();
    expect(activeIconPack()?.id, "the previewed pack must not outlive the page").toBe("glyphs");
  } finally {
    root.unmount();
  }
});

test("Escape focuses the built-in row when the editor's own glyphs are in use", async () => {
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root, onPickIconPack } = render();

  try {
    await openTab(host, "#tg-tab-icons");
    const glyphs = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-icons .tg-row")].find((r) =>
        r.textContent?.includes("Glyph Pack"),
      );
      expect(el, "glyph row").toBeDefined();
      return el!;
    });
    glyphs.focus();
    await userEvent.keyboard("{Escape}");

    const builtin = host.querySelector<HTMLElement>('#tg-panel-icons .tg-row[data-icon=""]')!;
    await vi.waitFor(() => expect(document.activeElement).toBe(builtin));
    expect(builtin.getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Enter}");
    expect(onPickIconPack).toHaveBeenCalledWith("");
    expect(onPickIconPack).not.toHaveBeenCalledWith("glyphs");
  } finally {
    root.unmount();
  }
});

const catalogueTheme = {
  id: "lotus",
  name: "Kanagawa Lotus",
  version: "1.0.0",
  author: "Mirac61",
  description: "Kanagawa's light variant",
  kind: "themes",
  file: { url: "https://example.test/themes/lotus/theme.json", sha256: "abc", size: 800 },
  preview: { url: "https://example.test/themes/lotus/preview.png", sha256: "def", size: 1500 },
};

test("the Themes list appends the catalogue and a click previews what is not installed", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();

  try {
    const row = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>('#tg-panel-themes .tg-row[data-catalog="lotus"]');
      expect(el, "catalogue row").not.toBeNull();
      return el!;
    });
    expect(host.querySelector("#tg-panel-themes .tg-divider")?.textContent).toContain("Available in ayaz-packs");
    row.click();

    // Not installed yet: the panel shows the catalogue picture and the row carries the install button.
    await vi.waitFor(() => {
      const pane = host.querySelector<HTMLElement>("#tg-panel-themes .pc-pane");
      expect(pane).not.toBeNull();
      expect(pane!.textContent).toContain("Kanagawa Lotus");
    });
    expect(row.querySelector(".tg-install")).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("an install from the list hands the folders back and the row turns installed", async () => {
  const lotus = {
    ...pack,
    id: "lotus",
    name: "Kanagawa Lotus",
    json: JSON.stringify({ id: "lotus", name: "Kanagawa Lotus", extends: "nord", ui: { bg0: "#f2ecbc" } }),
  };
  vi.spyOn(backend, "themePacks").mockResolvedValueOnce([]).mockResolvedValue([lotus]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  vi.spyOn(backend, "installPack").mockResolvedValue();
  const { host, root } = render();

  try {
    const row = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>('#tg-panel-themes .tg-row[data-catalog="lotus"]');
      expect(el, "catalogue row").not.toBeNull();
      return el!;
    });
    row.querySelector<HTMLButtonElement>(".tg-install")!.click();
    await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledWith("themes", "lotus"));
    // The reload lists the pack folder; the catalogue row disappears because its id is installed now.
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).toBeNull());
  } finally {
    root.unmount();
  }
});

test("the scope filter hides the installed packs or the catalogue", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-scope")).not.toBeNull());
    const chip = (label: string) =>
      [...host.querySelectorAll<HTMLButtonElement>(".tg-scope button")].find((b) => b.textContent === label)!;

    chip("Installed").click();
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).toBeNull());
    expect(host.querySelector("#tg-panel-themes .tg-row")).not.toBeNull();

    chip("Available").click();
    await vi.waitFor(() =>
      expect([...host.querySelectorAll("#tg-panel-themes .tg-row")].every((r) => r.getAttribute("data-catalog"))).toBe(true),
    );
  } finally {
    root.unmount();
  }
});

test("a catalogue that cannot be read says so in the list and retries", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const read = vi
    .spyOn(backend, "packCatalog")
    .mockRejectedValueOnce(new Error("network is unreachable"))
    .mockResolvedValue({ version: 1, themes: [catalogueTheme], icons: [], languages: [], plugins: [] });
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector(".tg-catalog-error")?.textContent).toContain("network is unreachable"));
    host.querySelector<HTMLButtonElement>(".tg-catalog-error button")!.click();
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).not.toBeNull());
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    root.unmount();
  }
});

test("the preview shows a code sample for the language of the file clicked", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const { host, root } = render();

  try {
    // The tree starts open, so every file row is there; its text carries the glyph before the name.
    const treeRow = async (name: string) =>
      vi.waitFor(() => {
        const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-themes .tg-entry")].find((r) =>
          r.textContent?.includes(name),
        );
        expect(el, `tree row ${name}`).toBeDefined();
        return el!;
      });
    const code = () => host.querySelector("#tg-panel-themes .tg-code")?.textContent ?? "";

    await vi.waitFor(() => expect(code()).toContain("function contrast"));
    (await treeRow("repository.rs")).click();
    await vi.waitFor(() => expect(code()).toContain("fn contrast"));
    (await treeRow("router.js")).click();
    await vi.waitFor(() => expect(code()).toContain("const rgb"));
    // The highlighting of the new file arrives too: a span of the Rust sample carries a syntax class.
    (await treeRow("repository.rs")).click();
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-themes .tg-code span[class]")).not.toBeNull());
  } finally {
    root.unmount();
  }
});

test("an installed pack carries a quiet check", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  const { host, root } = render();

  try {
    const row = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-themes .tg-row")].find((r) =>
        r.textContent?.includes("My Pack"),
      );
      expect(el, "pack row").toBeDefined();
      return el!;
    });
    expect(row.querySelector(".tg-installed")).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("the catalogue's rows start as skeletons while index.json is on its way", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  let arrive: (v: {
    version: number;
    themes: (typeof catalogueTheme)[];
    icons: never[];
    languages: never[];
    plugins: never[];
  }) => void = () => {};
  vi.spyOn(backend, "packCatalog").mockImplementation(
    () =>
      new Promise((resolve) => {
        arrive = resolve;
      }),
  );
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelectorAll("#tg-panel-themes .tg-skeleton").length).toBe(3));
    arrive({ version: 1, themes: [catalogueTheme], icons: [], languages: [], plugins: [] });
    await vi.waitFor(() => expect(host.querySelectorAll("#tg-panel-themes .tg-skeleton").length).toBe(0));
    expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).not.toBeNull();
  } finally {
    root.unmount();
  }
});

test("a picked catalogue row takes the selection from the installed list", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();

  try {
    const rowWith = (text: string) =>
      vi.waitFor(() => {
        const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-themes .tg-row")].find((r) => r.textContent?.includes(text));
        expect(el, `row ${text}`).toBeDefined();
        return el!;
      });
    const installed = await rowWith("My Pack");
    installed.click();
    await vi.waitFor(() => expect(installed.getAttribute("aria-selected")).toBe("true"));

    const catalogue = host.querySelector<HTMLElement>('#tg-panel-themes .tg-row[data-catalog="lotus"]')!;
    catalogue.click();
    await vi.waitFor(() => expect(catalogue.getAttribute("aria-selected")).toBe("true"));
    expect(installed.getAttribute("aria-selected")).toBe("false");
  } finally {
    root.unmount();
  }
});

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const catalogueIcon = {
  id: "gleam-icons",
  name: "Gleam Icons",
  version: "1.0.0",
  author: "Mirac61",
  description: "glyphs for Gleam",
  kind: "icons",
  file: { url: "https://example.test/icons/gleam-icons/icons.json", sha256: "abc", size: 400 },
  preview: null,
};

test("a theme search leaves the icon packs alone", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [catalogueIcon],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();

  try {
    // The search box belongs to the Themes tab; a name typed there must not hide icon packs it cannot show or clear.
    const search = await vi.waitFor(() => {
      const el = host.querySelector<HTMLInputElement>(".tg-search input");
      expect(el, "search box").not.toBeNull();
      return el!;
    });
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "lotus");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).not.toBeNull());

    host.querySelectorAll<HTMLButtonElement>(".tg-kind button")[1].click();
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-icons .tg-row[data-catalog="gleam-icons"]')).not.toBeNull());
  } finally {
    root.unmount();
  }
});

test("a theme the search hides cannot be paired all the way", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([dragonTheme]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([dragonIconPack]);
  const { host, root } = render(vi.fn(), vi.fn(), vi.fn(), false, { value: "kanagawa-dragon" });

  try {
    const pair = () => host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-use-pair");
    await vi.waitFor(() => expect(pair()?.disabled).toBe(false));

    const search = host.querySelector<HTMLInputElement>(".tg-search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "north");
    search.dispatchEvent(new Event("input", { bubbles: true }));

    // The row is filtered out, so Use theme is disabled; the pair action must not stay armed either.
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLButtonElement>("#tg-panel-themes .tg-preview-actions .settings-btn.save")!.disabled).toBe(
        true,
      ),
    );
    expect(pair()?.disabled).toBe(true);
  } finally {
    root.unmount();
  }
});

test("the arrows walk from the last installed row into the catalogue", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([pack]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme, { ...catalogueTheme, id: "second", name: "Second Pack" }],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();

  try {
    const installed = await vi.waitFor(() => {
      const el = [...host.querySelectorAll<HTMLElement>("#tg-panel-themes .tg-row")].find((r) =>
        r.textContent?.includes("My Pack"),
      );
      expect(el, "installed row").toBeDefined();
      return el!;
    });
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).not.toBeNull());

    installed.focus();
    await userEvent.keyboard("{ArrowDown}");
    // A catalogue row selects on focus, so the panel shows it and the next arrow keeps moving.
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("data-catalog")).toBe("lotus"));
    await vi.waitFor(() => expect(host.querySelector("#tg-panel-themes .pc-pane")?.textContent).toContain("Kanagawa Lotus"));
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("data-catalog")).toBe("second"));
  } finally {
    root.unmount();
  }
});

test("an older pack read does not undo a newer one", async () => {
  const lotus = {
    ...pack,
    id: "lotus",
    name: "Kanagawa Lotus",
    json: JSON.stringify({ id: "lotus", name: "Kanagawa Lotus", extends: "nord" }),
  };
  const mountRead = deferred<{ json: string }[]>();
  const installRead = deferred<{ json: string }[]>();
  vi.spyOn(backend, "themePacks")
    .mockReturnValueOnce(mountRead.promise as never)
    .mockReturnValueOnce(installRead.promise as never);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  vi.spyOn(backend, "installPack").mockResolvedValue();
  const { host, root } = render();

  try {
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).not.toBeNull());
    host.querySelector<HTMLButtonElement>('#tg-panel-themes .tg-row[data-catalog="lotus"] .tg-install')!.click();
    await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledWith("themes", "lotus"));

    // The read after the install lands first and lists the new pack as installed.
    installRead.resolve([lotus as never]);
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).toBeNull());
    // The mount read from before the install arrives late with the old list: it must not put the row back.
    mountRead.resolve([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(host.querySelector('#tg-panel-themes .tg-row[data-catalog="lotus"]')).toBeNull();
  } finally {
    root.unmount();
  }
});

test("a double click on a catalogue row installs it", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  vi.spyOn(backend, "installPack").mockResolvedValue();
  const { host, root } = render();

  try {
    const row = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>('#tg-panel-themes .tg-row[data-catalog="lotus"]');
      expect(el, "catalogue row").not.toBeNull();
      return el!;
    });
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledWith("themes", "lotus"));
  } finally {
    root.unmount();
  }
});

test("an install that outlives the gallery shows as busy and lands in the next one", async () => {
  const lotus = {
    ...pack,
    id: "lotus",
    name: "Kanagawa Lotus",
    json: JSON.stringify({ id: "lotus", name: "Kanagawa Lotus", extends: "nord" }),
  };
  const installed = vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  let finish = () => {};
  vi.spyOn(backend, "installPack").mockReturnValue(new Promise<void>((r) => (finish = r)));
  const row = (host: HTMLElement) => host.querySelector<HTMLElement>('#tg-panel-themes .tg-row[data-catalog="lotus"]');
  const first = render();
  await vi.waitFor(() => expect(row(first.host)).not.toBeNull());
  row(first.host)!.querySelector<HTMLButtonElement>(".tg-install")!.click();
  first.root.unmount();
  first.host.remove();

  const { host, root } = render();
  try {
    await vi.waitFor(() => expect(row(host)?.querySelector<HTMLButtonElement>(".tg-install")?.disabled).toBe(true));
    installed.mockResolvedValue([lotus]);
    finish();
    await vi.waitFor(() => expect(row(host)).toBeNull());
  } finally {
    root.unmount();
  }
});

test("a search without a match does not claim that everything is installed", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();
  try {
    await vi.waitFor(() => expect(host.querySelector('[data-catalog="lotus"]')).not.toBeNull());
    await userEvent.fill(host.querySelector<HTMLInputElement>("#tg-panel-themes input")!, "zzz");
    await vi.waitFor(() => expect(host.textContent).toContain("No pack in the catalogue matches this search"));
    expect(host.textContent).not.toContain("Everything the catalogue lists");
  } finally {
    root.unmount();
  }
});

const press = (el: HTMLElement, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const find = (host: HTMLElement, query: string) =>
  vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(query);
    expect(el, query).not.toBeNull();
    return el!;
  });

test("Esc on a catalogue row goes back to the pack in use of that list, even under Available", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([iconPackFile]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [catalogueIcon],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();
  try {
    for (const [tab, panel, installed] of [
      ["#tg-tab-themes", "#tg-panel-themes", "[data-theme]"],
      ["#tg-tab-icons", "#tg-panel-icons", "[data-icon]"],
    ]) {
      (await find(host, tab)).click();
      [...(await find(host, `${panel} .tg-scope`)).querySelectorAll("button")]
        .find((b) => b.textContent === "Available")!
        .click();
      const row = await find(host, `${panel} .tg-row[data-catalog]`);
      row.focus();
      press(row, "Escape");
      await vi.waitFor(() => expect(document.activeElement?.matches(`${panel} ${installed}`)).toBe(true));
    }
  } finally {
    root.unmount();
  }
});

test("changing the tab with the keyboard drops the catalogue selection", async () => {
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const { host, root } = render();
  try {
    (await find(host, "#tg-panel-themes .tg-row[data-catalog]")).click();
    press(await find(host, "#tg-tab-themes"), "ArrowRight");
    await find(host, '#tg-tab-icons[aria-selected="true"]');
    expect(host.textContent).not.toContain("Install it, then pick it");
  } finally {
    root.unmount();
  }
});

test("a pack list that cannot be read after an install can be read again", async () => {
  const lotus = {
    ...pack,
    id: "lotus",
    name: "Kanagawa Lotus",
    json: JSON.stringify({ id: "lotus", name: "Kanagawa Lotus", extends: "nord" }),
  };
  vi.spyOn(backend, "themePacks")
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error("permission denied"))
    .mockResolvedValue([lotus]);
  vi.spyOn(backend, "packCatalog").mockResolvedValue({
    version: 1,
    themes: [catalogueTheme],
    icons: [],
    languages: [],
    plugins: [],
  });
  const install = vi.spyOn(backend, "installPack").mockResolvedValue();
  const { host, root } = render();
  try {
    (await find(host, "#tg-panel-themes .tg-row[data-catalog] .tg-install")).click();
    (await find(host, "#tg-panel-themes .tg-unread button")).click();
    await vi.waitFor(() => expect(host.querySelector('#tg-panel-themes [data-theme="lotus"]')).not.toBeNull());
    expect(host.querySelector(".tg-unread")).toBeNull();
    expect(install).toHaveBeenCalledTimes(1);
  } finally {
    root.unmount();
  }
});

test("a pack read of a gallery that was left does not overwrite the next one's", async () => {
  let answer = (_: (typeof iconPackFile)[]) => {};
  const read = vi
    .spyOn(backend, "iconPacks")
    .mockReturnValueOnce(new Promise((r) => (answer = r)))
    .mockResolvedValue([iconPackFile]);
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  const first = render();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  first.root.unmount();
  first.host.remove();

  const { host, root } = render();
  try {
    (await find(host, "#tg-tab-icons")).click();
    await find(host, '[data-icon="glyphs"]');
    answer([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(host.querySelector('[data-icon="glyphs"]')).not.toBeNull();
    applyIconPack("glyphs");
    expect(activeIconPack()?.id).toBe("glyphs");
  } finally {
    root.unmount();
  }
});

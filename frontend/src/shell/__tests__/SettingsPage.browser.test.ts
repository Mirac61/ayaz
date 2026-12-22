import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Info } from "../../core/backend";
import { loadSettings, settings, setThemePacks } from "../../core/settings";
import "../../theme/tokens.css";
import "../shell.css";
import { backend } from "../../core/backend";
import { parseUserKeymap } from "../../core/keymap";
import { knownCommands } from "../commandList";
import { SettingsPage } from "../SettingsPage";

// A settings.json file with a comment in it, so a save can be checked for keeping it.
const FILE = `// keep me\n{\n  "fontSize": 13,\n  "wrap": false,\n  "vim": false\n}\n`;

// The old keymap.json of a user who bound one key.
const KEYMAP_FILE = `// mine\n[\n  { "keys": "<Space>w", "command": "file.save" }\n]\n`;

const readText = vi.hoisted(() => vi.fn());
const writeText = vi.hoisted(() => vi.fn());
const themePacks = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
const removeThemePack = vi.hoisted(() => vi.fn(async () => {}));
const iconPacks = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
const removeIconPack = vi.hoisted(() => vi.fn(async () => {}));
const packCatalog = vi.hoisted(() => vi.fn(async () => ({ version: 1, themes: [], icons: [], languages: [], plugins: [] })));
const onPackProgress = vi.hoisted(() => vi.fn(() => () => {}));
const closeWindow = vi.hoisted(() => vi.fn(async () => {}));
const plugins = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
const removePlugin = vi.hoisted(() => vi.fn(async (_name: string) => {}));
const reloadPlugins = vi.hoisted(() => vi.fn(async () => {}));
const closeHook = vi.hoisted(() => ({ ask: () => {} })); // the listener Go's app:close-request would call
const configHook = vi.hoisted(() => ({ fire: (_file: string) => {} })); // the listener for a save in another window
const ghostKeySet = vi.hoisted(() => vi.fn(async () => {}));
const ghostKeyHas = vi.hoisted(() => vi.fn(async () => false));
const ghostKeyClear = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../../core/backend", () => ({
  backend: {
    files: () => ({ readText, writeText }),
    onConfigChanged: (fn: (file: string) => void) => {
      configHook.fire = fn;
      return () => {};
    },
    onCloseRequest: (_ws: string, fn: () => void) => {
      closeHook.ask = fn;
      return () => {};
    },
    closeWindow,
    setAppearance: async () => {},
    setTitle: async () => {},
    themePacks,
    removeThemePack,
    iconPacks,
    removeIconPack,
    packCatalog,
    onPackProgress,
    installedLanguages: async () => [],
    themeBackground: async () => "",
    chooseThemeBackground: async () => false,
    removeThemeBackground: async () => {},
    agentKeyHas: async () => false,
    agentKeyPlace: async () => "keychain",
    agentKeySet: async () => {},
    agentKeyClear: async () => {},
    ghostKeySet,
    ghostKeyHas,
    ghostKeyClear,
    plugins,
    pluginSums: async () => ({}),
    removePlugin,
    reloadPlugins,
    showMarketplace: async () => {},
  },
}));

const ws: Info = { id: "settings", name: "ayaz", root: "/tmp/ayaz" };
const hosts: HTMLElement[] = [];
const roots: Root[] = [];

const mount = () => {
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  const root = createRoot(host);
  roots.push(root);
  root.render(createElement(SettingsPage, { ws }));
  return host;
};

const find = <T extends Element>(host: HTMLElement, selector: string, what: string) =>
  vi.waitFor(() => {
    const el = host.querySelector<T>(selector);
    expect(el, what).not.toBeNull();
    return el!;
  });

const category = async (host: HTMLElement, name: string) => {
  const nav = await find<HTMLElement>(host, '[role="tablist"]', "categories");
  const button = Array.from(nav.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) => b.textContent === name);
  expect(button, `category ${name}`).toBeTruthy();
  return button!;
};

// The raw pages are CodeMirror: click the text, then type through the real keyboard.
const type = async (host: HTMLElement, keys: string) => {
  const content = await find<HTMLElement>(host, ".settings-editor .cm-content", "raw editor");
  await userEvent.click(content);
  await userEvent.keyboard(keys);
};

beforeEach(() => {
  readText
    .mockReset()
    .mockImplementation(async (path: string) =>
      path === "keymap.json" ? { path, content: KEYMAP_FILE, mtime: 1 } : { path, content: FILE, mtime: 1 },
    );
  writeText.mockReset().mockResolvedValue(2);
  themePacks.mockReset().mockResolvedValue([]);
  removeThemePack.mockReset().mockResolvedValue(undefined);
  iconPacks.mockReset().mockResolvedValue([]);
  removeIconPack.mockReset().mockResolvedValue(undefined);
  packCatalog.mockReset().mockResolvedValue({ version: 1, themes: [], icons: [], languages: [], plugins: [] });
  onPackProgress.mockReset().mockReturnValue(() => {});
  closeWindow.mockClear();
  ghostKeySet.mockClear();
  ghostKeyHas.mockClear();
  ghostKeyClear.mockClear();
  plugins.mockReset().mockResolvedValue([]);
  removePlugin.mockReset().mockResolvedValue(undefined);
  reloadPlugins.mockClear();
  closeHook.ask = () => {};
  configHook.fire = () => {};
});

afterEach(() => {
  setThemePacks([]);
  localStorage.removeItem("ayaz.commands");
  // the page listens on the window: an unmounted one must not answer the next test's keys
  for (const root of roots.splice(0)) {
    root.unmount();
  }
  for (const host of hosts.splice(0)) {
    host.remove();
  }
  localStorage.removeItem("ayaz.sidebarWidth");
  setThemePacks([]);
  loadSettings("");
});

// Opens the choice list of a Select and clicks one of its entries.
async function choose(host: HTMLElement, button: HTMLElement, option: string) {
  await userEvent.click(button);
  const label = button.getAttribute("aria-label");
  const entry = [...host.querySelectorAll<HTMLElement>(`ul[aria-label="${label}"] li`)].find((li) => li.textContent === option);
  if (!entry) {
    throw new Error(`no entry "${option}" in the list of ${label}`);
  }
  await userEvent.click(entry);
}

test("the form shows the file's values and saves a toggle without losing its comments", async () => {
  const host = mount();
  const size = await find<HTMLInputElement>(host, 'input[aria-label="Font size"]', "font size");
  expect(size.value).toBe("13");

  const wrap = await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch");
  expect(wrap.getAttribute("aria-checked")).toBe("false");
  wrap.click();

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();

  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const [path, content] = writeText.mock.calls[0] as [string, string, number];
  expect(path).toBe("settings.json");
  expect(content).toContain("// keep me");
  expect(content).toContain('"wrap": true');
});

test("the sidebar shows one category at a time", async () => {
  const host = mount();
  await find(host, 'input[aria-label="Font size"]', "font size");
  expect(host.querySelector('input[aria-label="Font"]'), "editor rows").not.toBeNull();
  expect(host.querySelector('button[aria-label="Skin"]'), "markdown rows").toBeNull();

  (await category(host, "Markdown")).click();

  await find(host, 'button[aria-label="Skin"]', "skin");
  expect(host.querySelector('input[aria-label="Font size"]'), "editor rows after the click").toBeNull();
  expect((await category(host, "Markdown")).getAttribute("aria-selected")).toBe("true");
  expect((await category(host, "Editor")).getAttribute("aria-selected")).toBe("false");
});

test("the Themes page writes the slot at once instead of waiting for Save", async () => {
  const host = mount();
  (await category(host, "Themes")).click();
  await find(host, ".tg-row", "theme rows");

  // Follow system writes itself, then the dark slot takes the picked dark theme.
  const follow = await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Follow the system appearance"]', "follow");
  follow.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
  expect(writeText.mock.calls[writeText.mock.calls.length - 1][1]).toContain('"themeFollowsSystem": true');

  const darkSlot = await vi.waitFor(() => {
    const chips = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")];
    const chip = chips.find((b) => b.textContent === "Dark");
    expect(chip, "dark slot chip").toBeTruthy();
    return chip!;
  });
  darkSlot.click();
  const nord = await vi.waitFor(() => {
    const row = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"));
    expect(row, "nord row").toBeTruthy();
    return row!;
  });
  nord.click();
  await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
  host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();

  await vi.waitFor(() => expect(writeText.mock.calls[writeText.mock.calls.length - 1][1]).toContain('"themeDark": "nord"'));
  const [, content] = writeText.mock.calls[writeText.mock.calls.length - 1] as [string, string, number];
  expect(content).toContain("// keep me");
  expect(host.querySelector<HTMLButtonElement>(".settings-actions .save")!.disabled).toBe(true);
});

test("applying a theme leaves a draft on another page unsaved", async () => {
  const host = mount();
  (await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch")).click();

  (await category(host, "Themes")).click();
  await find(host, ".tg-row", "theme rows");
  const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
  nord.click();
  await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
  host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();

  await vi.waitFor(() => expect(writeText.mock.calls[writeText.mock.calls.length - 1][1]).toContain('"theme": "nord"'));
  const [, content] = writeText.mock.calls[writeText.mock.calls.length - 1] as [string, string, number];
  // the file keeps its saved false, not the draft's true
  expect(content).toContain('"wrap": false');

  // The draft survived the theme write, and the Save button still offers it.
  (await category(host, "Editor")).click();
  const wrap = await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch");
  expect(wrap.getAttribute("aria-checked")).toBe("true");
  expect(host.querySelector<HTMLButtonElement>(".settings-actions .save")!.disabled).toBe(false);
});

test("a matching theme and icon pack write together and preserve other drafts", async () => {
  const theme = {
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon",
    version: "1.0.0",
    author: "Mirac61",
    description: "",
    problem: "",
    json: JSON.stringify({ id: "kanagawa-dragon", name: "Kanagawa Dragon", extends: "kanagawa" }),
  };
  const icons = {
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon Icons",
    version: "1.0.0",
    author: "Mirac61",
    description: "",
    problem: "",
    json: JSON.stringify({ id: "kanagawa-dragon", name: "Kanagawa Dragon Icons", file: {}, folder: {} }),
  };
  themePacks.mockResolvedValue([theme]);
  iconPacks.mockResolvedValue([icons]);
  const host = mount();
  (await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch")).click();

  (await category(host, "Themes")).click();
  const row = await vi.waitFor(() => {
    const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Kanagawa Dragon"));
    expect(el, "Kanagawa Dragon theme row").toBeTruthy();
    return el!;
  });
  row.click();
  const pair = await find<HTMLButtonElement>(host, ".tg-use-pair", "combined theme and icons action");
  pair.click();

  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const [, content] = writeText.mock.calls[0] as [string, string, number];
  expect(content).toContain("// keep me");
  expect(content).toContain('"theme": "kanagawa-dragon"');
  expect(content).toContain('"iconPack": "kanagawa-dragon"');
  expect(content, "the unrelated draft is not saved").toContain('"wrap": false');
  expect(settings().theme).toBe("kanagawa-dragon");
  expect(settings().iconPack).toBe("kanagawa-dragon");
  await vi.waitFor(() => expect(host.querySelector(".tg-use-pair")).toBeNull());
  expect(host.querySelector<HTMLButtonElement>(".settings-actions .save")!.disabled).toBe(false);
});

test("Follow system pairing writes only the current slot and the global icons", async () => {
  const theme = {
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon",
    version: "1.0.0",
    author: "Mirac61",
    description: "",
    problem: "",
    json: JSON.stringify({ id: "kanagawa-dragon", name: "Kanagawa Dragon", extends: "kanagawa" }),
  };
  const icons = {
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon Icons",
    version: "1.0.0",
    author: "Mirac61",
    description: "",
    problem: "",
    json: JSON.stringify({ id: "kanagawa-dragon", name: "Kanagawa Dragon Icons", file: {}, folder: {} }),
  };
  readText.mockImplementation(async (path: string) => ({
    path,
    content: `// keep me\n{\n  "themeFollowsSystem": true,\n  "themeLight": "paper",\n  "themeDark": "paper"\n}\n`,
    mtime: 1,
  }));
  themePacks.mockResolvedValue([theme]);
  iconPacks.mockResolvedValue([icons]);
  const host = mount();
  (await category(host, "Themes")).click();
  const dark = await vi.waitFor(() => {
    const el = [...host.querySelectorAll<HTMLButtonElement>(".tg-filter button")].find((b) => b.textContent === "Dark");
    expect(el, "dark slot").toBeTruthy();
    return el!;
  });
  dark.click();
  const row = await vi.waitFor(() => {
    const el = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Kanagawa Dragon"));
    expect(el, "Kanagawa Dragon theme row").toBeTruthy();
    return el!;
  });
  row.click();
  const pair = await find<HTMLButtonElement>(host, ".tg-use-pair", "dark slot and icons action");
  expect(pair.textContent).toBe("Use for dark + icons everywhere");
  pair.click();

  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const [, content] = writeText.mock.calls[0] as [string, string, number];
  expect(content).toContain('"themeDark": "kanagawa-dragon"');
  expect(content).toContain('"themeLight": "paper"');
  expect(content).toContain('"iconPack": "kanagawa-dragon"');
  expect(content).toContain('"themeFollowsSystem": true');
  expect(content).not.toContain('"theme": "kanagawa-dragon"');
  expect(settings().themeDark).toBe("kanagawa-dragon");
  expect(settings().themeLight).toBe("paper");
  expect(settings().iconPack).toBe("kanagawa-dragon");
});

test("two immediate theme writes in a row both land, the last one wins", async () => {
  const host = mount();
  (await category(host, "Themes")).click();
  await find(host, ".tg-row", "theme rows");
  const row = (name: string) => [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes(name))!;
  const use = () => host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();
  const pick = async (name: string) => {
    row(name).click();
    await vi.waitFor(() => expect(row(name).getAttribute("aria-selected")).toBe("true"));
    use();
  };

  // Fire a second pick before the first write finishes: the chain must keep it, not drop it.
  await pick("Nord");
  await pick("Kanagawa");

  // The second click is never lost: the file ends on kanagawa, and the form agrees (nothing left to Save).
  await vi.waitFor(() => {
    const last = writeText.mock.calls[writeText.mock.calls.length - 1]?.[1] as string | undefined;
    expect(last).toContain('"theme": "kanagawa"');
  });
  await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>(".settings-actions .save")!.disabled).toBe(true));
  expect(settings().theme).toBe("kanagawa");
});

test("a JSON edit made while a theme write is pending survives the write", async () => {
  let release!: () => void;
  writeText.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => (release = resolve));
    return 2;
  });
  const host = mount();
  (await category(host, "Themes")).click();
  await find(host, ".tg-row", "theme rows");
  const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
  nord.click();
  await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
  host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));

  (await category(host, "JSON file")).click();
  await type(host, "// preserved draft{Enter}");
  const editor = await find<HTMLElement>(host, ".settings-editor .cm-content", "JSON editor");
  expect(editor.textContent).toContain("// preserved draft");

  release();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(editor.textContent).toContain("// preserved draft"));
  await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>(".settings-actions .save")!.disabled).toBe(false));
});

test("a raw JSON draft blocks the instant theme write instead of being thrown away", async () => {
  const host = mount();
  (await category(host, "JSON file")).click();
  await type(host, " "); // a valid edit, but one only the JSON page holds

  (await category(host, "Themes")).click();
  await find(host, ".tg-row", "theme rows");
  const nord = [...host.querySelectorAll<HTMLElement>(".tg-row")].find((r) => r.textContent?.includes("Nord"))!;
  nord.click();
  await vi.waitFor(() => expect(nord.getAttribute("aria-selected")).toBe("true"));
  host.querySelector<HTMLButtonElement>(".tg-preview-head .settings-btn.save")!.click();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  expect(banner.textContent).toContain("JSON file has unsaved edits");
  expect(writeText).not.toHaveBeenCalled();
});

test("a close request closes a clean window", async () => {
  const host = mount();
  await find(host, 'input[aria-label="Font size"]', "font size");

  closeHook.ask();

  await vi.waitFor(() => expect(closeWindow).toHaveBeenCalledTimes(1));
});

test("unsaved changes ask once before the window closes", async () => {
  const host = mount();
  (await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch")).click();
  await vi.waitFor(() => expect(host.querySelector(".dirty"), "dirty mark").not.toBeNull());

  closeHook.ask();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  expect(banner.textContent).toContain("Close again");
  expect(closeWindow).not.toHaveBeenCalled();

  closeHook.ask();
  await vi.waitFor(() => expect(closeWindow).toHaveBeenCalledTimes(1));
});

test("the category sidebar takes the file tree's width and a double click resets it", async () => {
  localStorage.setItem("ayaz.sidebarWidth", "400");
  const host = mount();

  const nav = await find<HTMLElement>(host, ".settings-nav", "categories");
  await vi.waitFor(() => expect(nav.getBoundingClientRect().width).toBe(400));

  await userEvent.dblClick(await find<HTMLElement>(host, ".settings-edge .resize", "edge"));

  await vi.waitFor(() => expect(nav.getBoundingClientRect().width).toBe(248));
  expect(localStorage.getItem("ayaz.sidebarWidth")).toBe("248");
});

test("opening the JSON page is not an edit: the file shows as it is and Save stays off", async () => {
  const host = mount();
  (await category(host, "JSON file")).click();

  const content = await find<HTMLElement>(host, ".settings-editor .cm-content", "json editor");
  expect(content.textContent).toContain("// keep me");
  expect(content.textContent).toContain('"fontSize"');
  const save = host.querySelector<HTMLButtonElement>(".settings-actions .save")!;
  expect(save.disabled).toBe(true);
  expect(host.querySelector(".dirty")).toBeNull();
});

test("the JSON page keeps a broken file out of settings.json", async () => {
  const host = mount();
  (await category(host, "JSON file")).click();

  await type(host, "{ControlOrMeta}a{{ broken");

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  await vi.waitFor(() => expect(banner.textContent).toContain("settings.json"));
  expect(writeText).not.toHaveBeenCalled();
});

test("the keymap page shows keymap.json in the editor and saves its own file", async () => {
  const host = mount();
  (await category(host, "Keymaps")).click();

  const content = await find<HTMLElement>(host, ".settings-editor .cm-content", "keymap editor");
  expect(content.textContent).toContain("file.save");
  expect((await find<HTMLElement>(host, ".titlebar-file .name", "band file")).textContent).toBe("keymap.json");
  const save = host.querySelector<HTMLButtonElement>(".settings-actions .save")!;
  expect(save.disabled).toBe(true);

  // A typed space leaves the list valid, wherever the caret landed, and makes the page dirty.
  await type(host, " ");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();

  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const [path, body] = writeText.mock.calls[0] as [string, string, number];
  expect(path).toBe("keymap.json");
  expect(body).not.toBe(KEYMAP_FILE);
  expect(body).toContain("file.save");
});

test("invalid keymap structure is rejected before writing keymap.json", async () => {
  const host = mount();
  (await category(host, "Keymaps")).click();
  await find(host, ".settings-editor .cm-content", "keymap editor");

  await type(host, "{ControlOrMeta}a123");

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  await vi.waitFor(() => expect(banner.textContent).toContain("keymap.json"));
  expect(writeText).not.toHaveBeenCalled();
});

test("unsaved JSON edits still guard window close after switching to a form category", async () => {
  const host = mount();
  (await category(host, "JSON file")).click();
  await find(host, ".settings-editor .cm-content", "json editor");

  await type(host, " ");
  (await category(host, "Editor")).click();
  await find(host, 'input[aria-label="Font size"]', "font size");

  closeHook.ask();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  expect(banner.textContent).toContain("Close again");
  expect(closeWindow).not.toHaveBeenCalled();
});

test("Revert restores unsaved form changes from disk", async () => {
  const host = mount();
  const wrap = await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Wrap long lines"]', "wrap switch");
  expect(wrap.getAttribute("aria-checked")).toBe("false");
  wrap.click();
  await vi.waitFor(() => expect(wrap.getAttribute("aria-checked")).toBe("true"));

  const revert = Array.from(host.querySelectorAll<HTMLButtonElement>(".settings-actions .settings-btn")).find(
    (b) => b.textContent === "Revert",
  )!;
  revert.click();

  await vi.waitFor(() => expect(wrap.getAttribute("aria-checked")).toBe("false"));
  expect(host.querySelector(".dirty")).toBeNull();
});

test("Editing: ghost completion is switched on and its delay set from the form, written as one object", async () => {
  const host = mount();
  (await category(host, "Editing")).click();
  const on = await find<HTMLButtonElement>(host, '[role="switch"][aria-label="Ghost completion"]', "ghost switch");
  expect(on.getAttribute("aria-checked")).toBe("false");
  on.click();
  const delay = await find<HTMLInputElement>(host, 'input[aria-label="Ghost delay"]', "ghost delay");
  expect(delay.value).toBe("300");
  await userEvent.fill(delay, "450");
  expect((await find<HTMLElement>(host, 'button[aria-label="Ghost provider"]', "ghost provider")).textContent).toContain(
    "GitHub Copilot",
  );

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const content = (writeText.mock.calls[0] as [string, string, number])[1];
  expect(JSON.parse(content.replace(/^\/\/.*\n/, "")).ghost).toEqual({
    enabled: true,
    delayMs: 450,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
});

test("Editing: the endpoint and the model show up for the openai-compatible provider and go into settings.json", async () => {
  const host = mount();
  (await category(host, "Editing")).click();
  // with Copilot chosen there is no endpoint to set
  expect(host.querySelector('input[aria-label="Ghost endpoint"]')).toBeNull();

  await choose(
    host,
    await find<HTMLElement>(host, 'button[aria-label="Ghost provider"]', "ghost provider"),
    "Ollama / Codestral",
  );

  const endpoint = await find<HTMLInputElement>(host, 'input[aria-label="Ghost endpoint"]', "ghost endpoint");
  await userEvent.fill(endpoint, "http://localhost:11434");
  const model = await find<HTMLInputElement>(host, 'input[aria-label="Ghost model"]', "ghost model");
  await userEvent.fill(model, "qwen2.5-coder:1.5b");

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const content = (writeText.mock.calls[0] as [string, string, number])[1];
  expect(JSON.parse(content.replace(/^\/\/.*\n/, "")).ghost).toEqual({
    enabled: false,
    delayMs: 300,
    provider: "openai-compatible",
    endpoint: "http://localhost:11434",
    model: "qwen2.5-coder:1.5b",
  });
});

test("Editing: the presets fill the endpoint and the model", async () => {
  const host = mount();
  (await category(host, "Editing")).click();
  await choose(
    host,
    await find<HTMLElement>(host, 'button[aria-label="Ghost provider"]', "ghost provider"),
    "Ollama / Codestral",
  );

  const ollama = [...host.querySelectorAll<HTMLButtonElement>(".set-button")].find((b) => b.textContent === "Ollama")!;
  ollama.click();

  await vi.waitFor(() =>
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Ghost endpoint"]')!.value).toBe("http://localhost:11434"),
  );
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Ghost model"]')!.value).toBe("qwen2.5-coder:1.5b");
});

test("Editing: the ghost key goes to the keychain with the endpoint, never into settings.json", async () => {
  const host = mount();
  (await category(host, "Editing")).click();
  await choose(
    host,
    await find<HTMLElement>(host, 'button[aria-label="Ghost provider"]', "ghost provider"),
    "Ollama / Codestral",
  );
  await userEvent.fill(
    await find<HTMLInputElement>(host, 'input[aria-label="Ghost endpoint"]', "ghost endpoint"),
    "http://localhost:11434",
  );

  await userEvent.fill(await find<HTMLInputElement>(host, 'input[aria-label="Ghost API key"]', "ghost key"), "sk-ghost_1234");
  const saveKey = [...host.querySelectorAll<HTMLButtonElement>(".set-button")].find((b) => b.textContent === "Save")!;
  saveKey.click();

  await vi.waitFor(() => expect(ghostKeySet).toHaveBeenCalledWith("http://localhost:11434", "sk-ghost_1234"));
  // the key is not written into the file
  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const content = (writeText.mock.calls[0] as [string, string, number])[1];
  expect(content).not.toContain("sk-ghost_1234");
});

test("Editing: ghost key shows Kept when stored, removes on click, and reports invalid key", async () => {
  ghostKeyHas.mockResolvedValueOnce(true);
  const host = mount();
  (await category(host, "Editing")).click();
  await choose(
    host,
    await find<HTMLElement>(host, 'button[aria-label="Ghost provider"]', "ghost provider"),
    "Ollama / Codestral",
  );
  await userEvent.fill(
    await find<HTMLInputElement>(host, 'input[aria-label="Ghost endpoint"]', "ghost endpoint"),
    "http://localhost:11434",
  );

  await vi.waitFor(() => {
    const removeBtn = [...host.querySelectorAll<HTMLButtonElement>(".set-button")].find((b) => b.textContent === "Remove");
    expect(removeBtn).toBeDefined();
  });
  const removeKey = [...host.querySelectorAll<HTMLButtonElement>(".set-button")].find((b) => b.textContent === "Remove")!;
  removeKey.click();
  await vi.waitFor(() => expect(ghostKeyClear).toHaveBeenCalledTimes(1));

  ghostKeySet.mockRejectedValueOnce(new Error("Invalid key"));
  const keyInput = await find<HTMLInputElement>(host, 'input[aria-label="Ghost API key"]', "ghost key");
  await vi.waitFor(() => expect(keyInput.placeholder).not.toBe("••••••••••••"));
  await userEvent.fill(keyInput, "bad key");
  const saveKey = [...host.querySelectorAll<HTMLButtonElement>(".set-button")].find((b) => b.textContent === "Save")!;
  saveKey.click();
  await vi.waitFor(() => expect(host.textContent).toContain("Invalid key"));
});

test("Markdown: switching Tables redraws its preview from the form and writes the list", async () => {
  const host = mount();
  (await category(host, "Markdown")).click();
  const select = await find<HTMLButtonElement>(host, 'button[aria-label="Tables"]', "tables choice");
  expect(select.textContent).toBe("Hybrid");
  const preview = await find<HTMLElement>(host, '.set-preview[data-element="tables"]', "tables preview");
  await find(preview, ".cm-md-table table", "the table drawn by the live view");

  await choose(host, select, "Editor");
  await vi.waitFor(() => {
    expect(preview.querySelector(".cm-md-table")).toBeNull();
    expect(preview.querySelector(".cm-md-table-src")).not.toBeNull();
  });
  // The form drives the preview, not settings(): nothing is saved yet
  expect(writeText).not.toHaveBeenCalled();

  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect((writeText.mock.calls[0] as [string, string])[1]).toMatch(/"markdownHybrid": \[\s*"code"\s*\]/);
});

test("Markdown: a preview set to Editor shows the source marks, not rendered HTML", async () => {
  const host = mount();
  (await category(host, "Markdown")).click();
  const select = await find<HTMLButtonElement>(host, 'button[aria-label="Headings"]', "headings choice");
  const preview = await find<HTMLElement>(host, '.set-preview[data-element="headings"]', "headings preview");
  await choose(host, select, "Editor");
  await vi.waitFor(() => expect(preview.querySelector(".cm-content")?.textContent).toContain("## A heading"));
  expect(preview.querySelector(".cm-reading")).toBeNull();
  await choose(host, select, "Hybrid");
  await vi.waitFor(() => expect(preview.querySelector(".cm-content")?.textContent).not.toContain("#"));
});

test("Markdown: every element has a labelled choice, and the preview wraps under the row in a narrow window", async () => {
  const host = mount();
  host.style.width = "420px";
  (await category(host, "Markdown")).click();
  for (const name of ["Headings", "Text styles", "Links", "Lists", "Code blocks", "Tables", "Images"]) {
    await find(host, `button[aria-label="${name}"]`, name);
  }
  const preview = await find<HTMLElement>(host, '.set-preview[data-element="headings"]', "headings preview");
  const row = preview.closest<HTMLElement>(".set-row")!;
  const control = row.querySelector(".set-control")!;
  await vi.waitFor(() =>
    expect(preview.getBoundingClientRect().top).toBeGreaterThanOrEqual(control.getBoundingClientRect().bottom),
  );
  expect(preview.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right);
});

test("the choice list opens under its button, Esc and a pick close it, the pick is the form's value", async () => {
  const host = mount();
  (await category(host, "Agent")).click();
  const button = await find<HTMLButtonElement>(host, 'button[aria-label="Sign in"]', "sign-in choice");
  expect(button.textContent).toBe("Automatic");
  await userEvent.click(button);
  const list = await find<HTMLElement>(host, 'ul[aria-label="Sign in"]', "the list");
  expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Automatic", "Login", "API key"]);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(host.querySelector('ul[aria-label="Sign in"]')).toBeNull());
  await choose(host, button, "API key");
  await vi.waitFor(() => expect(button.textContent).toBe("API key"));
  expect(host.querySelector('ul[aria-label="Sign in"]')).toBeNull();
});

test("the Commands page shows the catalogue before a workspace publishes it", async () => {
  const host = mount();
  await userEvent.click(await find<HTMLButtonElement>(host, "#settings-tab-commands", "tab"));
  await vi.waitFor(() =>
    expect([...host.querySelectorAll(".set-command .set-label")].map((e) => e.textContent)).toContain("Save all files"),
  );
  expect(host.querySelectorAll(".set-command").length).toBeGreaterThan(20);
});

test("an external keymap save refreshes the Commands page", async () => {
  localStorage.setItem("ayaz.commands", JSON.stringify([{ id: "file.save", title: "Save file" }]));
  const host = mount();
  await userEvent.click(await find<HTMLButtonElement>(host, "#settings-tab-commands", "tab"));
  const bindings = () => [...host.querySelectorAll(".set-command:first-of-type .key-binding")].map((k) => k.textContent);
  await vi.waitFor(() => expect(bindings()).toContain("w"));

  readText.mockImplementation(async (path: string) =>
    path === "keymap.json"
      ? { path, content: `[{ "keys": "<Space>e", "command": "file.save" }]`, mtime: 2 }
      : { path, content: FILE, mtime: 1 },
  );
  configHook.fire("keymap.json");

  await vi.waitFor(() => expect(bindings()).toContain("e"));
  expect(bindings()).not.toContain("w");
});

test("an automatic keymap reload keeps edits typed while it reads", async () => {
  const host = mount();
  await userEvent.click(await find<HTMLButtonElement>(host, "#settings-tab-keymaps", "tab"));
  const editor = await find<HTMLElement>(host, ".settings-editor .cm-content", "raw editor");
  await userEvent.click(editor); // focus, so the draft is clean when the event arrives

  let release!: () => void;
  readText.mockImplementation(async (path: string) => {
    if (path === "keymap.json") {
      await new Promise<void>((r) => (release = r));
      return { path, content: "[]", mtime: 2 };
    }
    return { path, content: FILE, mtime: 1 };
  });
  configHook.fire("keymap.json");
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));

  // The read is still running: these edits are newer than the disk content it will return.
  await userEvent.keyboard("// typed{Enter}");
  release();

  await vi.waitFor(() => expect(editor.textContent).toContain("// typed"));
  expect(editor.textContent).not.toBe("[]");
});

test("the Commands filter matches a literal command id", async () => {
  localStorage.setItem("ayaz.commands", JSON.stringify([{ id: "lsp.workspaceSymbols", title: "Workspace symbols" }]));
  const host = mount();
  await userEvent.click(await find<HTMLButtonElement>(host, "#settings-tab-commands", "tab"));
  const filter = await find<HTMLInputElement>(host, "[aria-label='Filter commands']", "filter");
  await userEvent.fill(filter, "lsp.workspaceSymbols");
  await vi.waitFor(() => expect(host.querySelectorAll(".set-command")).toHaveLength(1));
});

test("keymap.json with an unknown command is not written", async () => {
  localStorage.setItem("ayaz.commands", JSON.stringify([{ id: "file.save", title: "Save file" }]));
  readText.mockImplementation(async (path: string) =>
    path === "keymap.json"
      ? { path, content: `[{ "keys": "<Space>x", "command": "missing.command" }]`, mtime: 1 }
      : { path, content: FILE, mtime: 1 },
  );
  const host = mount();
  (await category(host, "Keymaps")).click();
  await find(host, ".settings-editor .cm-content", "keymap editor");

  await type(host, " ");
  const save = await find<HTMLButtonElement>(host, ".settings-actions .save", "save button");
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  save.click();

  const banner = await find<HTMLElement>(host, ".settings-banner", "problem banner");
  await vi.waitFor(() => expect(banner.textContent).toContain("unknown command"));
  expect(writeText).not.toHaveBeenCalled();
});

test("the Commands page lists the published commands with their keys, keymap.json included", async () => {
  localStorage.setItem("ayaz.commands", JSON.stringify([{ id: "file.save", title: "Save file" }]));
  const host = mount();
  const tab = await find<HTMLButtonElement>(host, "#settings-tab-commands", "tab");
  await userEvent.click(tab);
  await vi.waitFor(() => expect(host.querySelector(".set-command [aria-label='Space']")).not.toBeNull());
  const bound = [...host.querySelectorAll(".set-command:first-of-type .key-binding")].map((k) => k.textContent);
  expect(bound).toContain("w");
  await userEvent.fill(await find<HTMLInputElement>(host, "[aria-label='Filter commands']", "filter"), "set nowrap");
  await vi.waitFor(() => expect(host.querySelectorAll(".set-command")).toHaveLength(1));
});

test("the Window theme dropdown shows theme names, not raw ids", async () => {
  const host = mount();
  (await category(host, "Window")).click();
  const select = await find<HTMLButtonElement>(host, 'button[aria-label="Theme"]', "theme select");
  expect(select.textContent).toContain("Frostnacht"); // the default theme, by name
  await userEvent.click(select);
  const list = await find<HTMLElement>(host, 'ul[aria-label="Theme"]', "theme list");
  const labels = [...list.querySelectorAll("li")].map((li) => li.textContent);
  expect(labels).toContain("Tokyo Night");
  expect(labels).not.toContain("tokyo-night");
});

test("an open theme list closes when a reload enables Follow system", async () => {
  const host = mount();
  (await category(host, "Window")).click();
  const select = await find<HTMLButtonElement>(host, 'button[aria-label="Theme"]', "theme select");
  await userEvent.click(select);
  await find<HTMLElement>(host, 'ul[aria-label="Theme"]', "theme list");

  readText.mockImplementation(async (path: string) =>
    path === "keymap.json"
      ? { path, content: KEYMAP_FILE, mtime: 1 }
      : {
          path,
          content: `// keep me\n{\n  "themeFollowsSystem": true,\n  "themeLight": "paper",\n  "themeDark": "nord"\n}\n`,
          mtime: 2,
        },
  );
  configHook.fire("settings.json");

  await vi.waitFor(() => expect(select.disabled).toBe(true));
  await vi.waitFor(() => expect(host.querySelector('ul[aria-label="Theme"]')).toBeNull());
});

test("the Window theme display follows a desktop switch", async () => {
  let dark = false;
  const listeners: (() => void)[] = [];
  const media = {
    get matches() {
      return dark;
    },
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener: (_: string, fn: () => void) => {
      const i = listeners.indexOf(fn);
      if (i >= 0) {
        listeners.splice(i, 1);
      }
    },
  } as unknown as MediaQueryList;
  const spy = vi.spyOn(window, "matchMedia").mockReturnValue(media);
  readText.mockImplementation(async (path: string) =>
    path === "keymap.json"
      ? { path, content: KEYMAP_FILE, mtime: 1 }
      : {
          path,
          content: `// keep me\n{\n  "themeFollowsSystem": true,\n  "themeLight": "paper",\n  "themeDark": "nord"\n}\n`,
          mtime: 1,
        },
  );

  try {
    const host = mount();
    (await category(host, "Window")).click();
    const select = await find<HTMLButtonElement>(host, 'button[aria-label="Theme"]', "theme select");
    await vi.waitFor(() => expect(select.textContent).toContain("Paper"));

    dark = true;
    for (const fn of [...listeners]) {
      fn();
    }
    await vi.waitFor(() => expect(select.textContent).toContain("Nord"));
  } finally {
    spy.mockRestore();
  }
});

test("the Window theme dropdown is disabled while Follow system owns the theme", async () => {
  readText.mockImplementation(async (path: string) =>
    path === "keymap.json"
      ? { path, content: KEYMAP_FILE, mtime: 1 }
      : {
          path,
          content: `// keep me\n{\n  "themeFollowsSystem": true,\n  "themeLight": "paper",\n  "themeDark": "nord"\n}\n`,
          mtime: 1,
        },
  );
  const host = mount();
  (await category(host, "Window")).click();
  const select = await find<HTMLButtonElement>(host, 'button[aria-label="Theme"]', "theme select");
  // Writing "theme" would do nothing while a slot is active, so the control is disabled and points to the Themes page.
  expect(select.disabled).toBe(true);
  expect(select.closest(".set-row")!.textContent).toContain("Themes page");
  select.click(); // a disabled button ignores the click
  expect(host.querySelector('ul[aria-label="Theme"]')).toBeNull(); // it does not open
});

test("the categories work with the arrow keys alone", async () => {
  const host = mount();
  (await category(host, "Editor")).focus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  const tab = await category(host, "Themes");
  await vi.waitFor(() => expect(tab.getAttribute("aria-selected")).toBe("true"));
  expect(document.activeElement).toBe(tab);
  await userEvent.keyboard("{Home}{ArrowUp}");
  const last = await category(host, "JSON file");
  await find(host, ".settings-editor .cm-content", "the raw page");
  expect(document.activeElement).toBe(last); // the editor does not take the focus from the categories
  await userEvent.keyboard("{ArrowUp}{ArrowUp}");
  expect(document.activeElement).toBe(await category(host, "Commands"));
});

test("Esc leaves the window open in a dialog, a text field, when handled and when held", async () => {
  const host = mount();
  await userEvent.click(await category(host, "Themes"));
  await find(host, ".tg-more", "Get more");

  const esc = (target: EventTarget, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
  esc(document.body, { repeat: true });
  const field = host.appendChild(document.createElement("input"));
  esc(field);
  const ask = host.appendChild(document.createElement("div"));
  ask.setAttribute("role", "alertdialog");
  esc(document.body);
  ask.remove();
  const handled = (e: Event) => e.preventDefault();
  // not a text field: only the page's own "handled" check can hold the window open here
  const row = host.appendChild(document.createElement("div"));
  row.addEventListener("keydown", handled);
  esc(row);
  expect(closeWindow).not.toHaveBeenCalled();
  esc(document.body);
  expect(closeWindow).toHaveBeenCalledTimes(1);
});

test("a binding to a removed plugin does not invalidate keymap.json", () => {
  expect(parseUserKeymap('[{ "keys": "<Space>zz", "command": "plugin.gone" }]', knownCommands())).toHaveLength(1);
});

test("Get more asks for the marketplace, and Esc still closes from the Themes page only", async () => {
  const show = vi.spyOn(backend, "showMarketplace").mockResolvedValue();
  const host = mount();
  await userEvent.click(await category(host, "Themes"));
  await userEvent.click(await find(host, ".tg-more", "Get more"));
  expect(show).toHaveBeenCalledTimes(1);
  expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).not.toContain("Plugins");

  await userEvent.click(await category(host, "Editor"));
  await userEvent.keyboard("{Escape}");
  expect(closeWindow).not.toHaveBeenCalled();
  await userEvent.click(await category(host, "Themes"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(closeWindow).toHaveBeenCalled());
});

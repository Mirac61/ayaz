import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import { backend, type CatalogPack, type InstalledLanguage } from "../../core/backend";
import { loadSettings, setThemePacks } from "../../core/settings";
import { installIconPacks } from "../../theme/iconPacks";
import { Marketplace } from "../Marketplace";
import { MARKET, wishMarket } from "../marketWish";
import { viewerFor } from "../../core/viewers";
import "../../viewers/market";

type Kind = "themes" | "icons" | "languages" | "plugins";

const offer = (kind: Kind, id: string, name: string, version = "1.1.0"): CatalogPack => ({
  id,
  name,
  version,
  author: "Tester",
  description: `${name} from the catalogue`,
  kind,
  file: { url: "u", sha256: "new", size: 1 },
  preview: null,
  readme: null,
});

const commands = [
  { label: "Language server", command: "pyright-langserver --stdio" },
  { label: "Install formatter (windows)", command: "winget install astral-sh.ruff " + "x".repeat(300) },
  { label: "Install debugger (all)", command: "pip install debugpy" },
];

const themeFile = (id: string, version = "1.0.0") => ({
  id,
  name: id === "dusk" ? "Dusk" : id,
  version,
  author: "Tester",
  description: "",
  problem: "",
  json: JSON.stringify({ id, extends: "nord" }),
});
const iconFile = (id: string, version = "1.0.0") => ({
  id,
  name: "Glyphs",
  version,
  author: "Tester",
  description: "",
  problem: "",
  json: JSON.stringify({ id, name: "Glyphs", file: { ts: ["\ue700", "#ff0000"] } }),
});
const language = (version: string, problem = "", name = "Python"): InstalledLanguage => ({
  id: "python",
  name,
  version,
  problem,
  languageIds: {},
  extensions: ["py"],
  languageId: "python",
  server: "pyright",
  serverCommand: "pyright-langserver --stdio",
  formatter: "",
  debugger: "",
  tests: "",
  install: {},
});

// The config folder and the catalogue of one test; every backend call reads or changes it.
let have: {
  themes: ReturnType<typeof themeFile>[];
  icons: ReturnType<typeof iconFile>[];
  languages: InstalledLanguage[];
  plugins: Record<string, string>;
};
let offered: Record<Kind, CatalogPack[]>;
let settingsText = "";
let changed: Parameters<typeof backend.onConfigChanged>[0] = () => {};
const roots: ReturnType<typeof createRoot>[] = [];

beforeEach(() => {
  have = { themes: [], icons: [], languages: [], plugins: {} };
  offered = {
    themes: [offer("themes", "dusk", "Dusk")],
    icons: [offer("icons", "glyphs", "Glyphs")],
    languages: [offer("languages", "python", "Python")],
    plugins: [offer("plugins", "wordcount", "Word count")],
  };
  settingsText = "";
  vi.spyOn(backend, "packCatalog").mockImplementation(async () => ({ version: 1, ...offered }));
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  vi.spyOn(backend, "onConfigChanged").mockImplementation((fn) => {
    changed = fn;
    return () => {};
  });
  vi.spyOn(backend, "themePacks").mockImplementation(async () => have.themes);
  vi.spyOn(backend, "iconPacks").mockImplementation(async () => have.icons);
  vi.spyOn(backend, "installedLanguages").mockImplementation(async () => have.languages);
  vi.spyOn(backend, "plugins").mockImplementation(async () => Object.keys(have.plugins));
  vi.spyOn(backend, "pluginSums").mockImplementation(async () => have.plugins);
  vi.spyOn(backend, "settings").mockImplementation(async () => settingsText);
  vi.spyOn(backend, "saveSettings").mockImplementation(async (_, next) => void (settingsText = next));
  vi.spyOn(backend, "installPack").mockImplementation(async (kind, id) => {
    if (kind === "themes") {
      have.themes = [themeFile(id, "1.1.0")];
    } else {
      have.icons = [iconFile(id, "1.1.0")];
    }
  });
  vi.spyOn(backend, "installPlugin").mockImplementation(async (id) => void (have.plugins = { [id]: "new" }));
  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python",
    version: "1.1.0",
    sha256: "shown-sha",
    commands,
  });
  vi.spyOn(backend, "installLanguagePack").mockImplementation(async () => void (have.languages = [language("1.1.0")]));
  vi.spyOn(backend, "removeLanguagePack").mockImplementation(async () => void (have.languages = []));
  vi.spyOn(backend, "removeThemePack").mockImplementation(async () => void (have.themes = []));
  vi.spyOn(backend, "removeIconPack").mockImplementation(async () => void (have.icons = []));
  vi.spyOn(backend, "removePlugin").mockImplementation(async () => void (have.plugins = {}));
  vi.spyOn(backend, "reloadPlugins").mockResolvedValue();
});

afterEach(() => {
  roots.splice(0).forEach((r) => r.unmount());
  setThemePacks([]);
  installIconPacks([]);
  loadSettings("");
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.height = "600px";
  const root = createRoot(host);
  roots.push(root);
  root.render(createElement(Marketplace, { autoFocus: true }));
  return host;
}

const button = (label: string, root: ParentNode = document) =>
  vi.waitFor(() => {
    const b = [...root.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === label);
    expect(b, `button ${label}`).toBeTruthy();
    return b!;
  });
const press = async (label: string, root: ParentNode = document) => userEvent.click(await button(label, root));
const dialog = () =>
  vi.waitFor(() => {
    const d = document.querySelector<HTMLDialogElement>("dialog[open]");
    expect(d).not.toBeNull();
    return d!;
  });
const closed = () => vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
const rows = () => [...document.querySelectorAll("[data-pack]")].map((r) => r.getAttribute("data-pack"));
const row = (key: string) => document.querySelector(`[data-pack="${key}"]`)?.textContent ?? "";
const alert = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent).join(" ");
const all = ["themes/dusk", "icons/glyphs", "languages/python", "plugins/wordcount"];
const listed = () => vi.waitFor(() => expect(rows()).toEqual(all));

test("search and every kind filter narrow the one list, and Installed hides the rest", async () => {
  have.icons = [iconFile("glyphs", "1.1.0")];
  mount();
  await listed();
  for (const [label, key] of [
    ["Themes", all[0]],
    ["Icons", all[1]],
    ["Languages", all[2]],
    ["Plugins", all[3]],
  ]) {
    await press(label);
    await vi.waitFor(() => expect(rows()).toEqual([key]));
  }
  await press("All");
  await listed();

  const search = document.querySelector<HTMLInputElement>(".mk-search")!;
  await userEvent.fill(search, "  WORD ");
  await vi.waitFor(() => expect(rows()).toEqual(["plugins/wordcount"]));
  await userEvent.fill(search, "from the catalogue"); // the description counts too
  await listed();
  await userEvent.fill(search, "zzz");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Nothing matches this search."));
  await userEvent.fill(search, "");

  await userEvent.click(document.querySelector(".mk-installed input")!);
  await vi.waitFor(() => expect(rows()).toEqual(["icons/glyphs"]));
});

test("a wish filters a list that is already open", async () => {
  mount();
  await listed();
  await userEvent.click(document.querySelector(".mk-installed input")!);
  wishMarket({ kind: "languages", query: "python" });
  await vi.waitFor(() => expect(rows()).toEqual(["languages/python"]));
});

test("a wish made before the list opens is read on mount", async () => {
  wishMarket({ kind: "plugins", query: "" });
  mount();
  await vi.waitFor(() => expect(rows()).toEqual(["plugins/wordcount"]));
});

test.each([
  ["themes", "Dusk"],
  ["icons", "Glyphs"],
] as const)("%s install, update and remove", async (kind, name) => {
  mount();
  await press(`Install ${name}`);
  await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledWith(kind, kind === "themes" ? "dusk" : "glyphs"));
  await button(`Remove ${name}`);

  have = { ...have, themes: [themeFile("dusk")], icons: [iconFile("glyphs")] };
  changed(kind);
  await press(`Update ${name}`);
  const ask = await dialog();
  expect(ask.textContent).toContain("The pack folder you have is replaced");
  await press("Update", ask);
  await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(row(`${kind}/${kind === "themes" ? "dusk" : "glyphs"}`)).not.toContain("available"));

  await press(`Remove ${name}`);
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(kind === "themes" ? backend.removeThemePack : backend.removeIconPack).toHaveBeenCalled());
  await button(`Install ${name}`);
});

test("a plugin says what it may do before it installs or updates, and Cancel does nothing", async () => {
  mount();
  await press("Install Word count");
  let ask = await dialog();
  expect(ask.textContent).toContain("can replace it. It gets no files and no network");
  expect(ask.textContent).not.toContain("is replaced");
  expect(document.activeElement?.textContent).toBe("Cancel");
  await userEvent.keyboard("{Enter}");
  await closed();
  expect(backend.installPlugin).not.toHaveBeenCalled();

  await press("Install Word count");
  await press("Install", await dialog());
  await vi.waitFor(() => expect(backend.installPlugin).toHaveBeenCalledWith("wordcount", "new"));
  await vi.waitFor(() => expect(row("plugins/wordcount")).toContain("Command “Plugin: wordcount”"));

  have.plugins = { wordcount: "old" };
  changed("plugins");
  await press("Update Word count");
  ask = await dialog();
  expect(ask.textContent).toContain("The plugin file you have is replaced");
  await press("Update", ask);
  await vi.waitFor(() => expect(backend.installPlugin).toHaveBeenCalledTimes(2));
  // the same file as the catalogue's: nothing left to update
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Update Word count"]')).toBeNull());

  await press("Remove Word count");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(backend.removePlugin).toHaveBeenCalledWith("wordcount"));
  await button("Install Word count");
});

test("a failed download says why in its row", async () => {
  vi.spyOn(backend, "installPack").mockRejectedValue(new Error("the sha256 does not match"));
  mount();
  await press("Install Dusk");
  await vi.waitFor(() => expect(row("themes/dusk")).toContain("sha256"));
});

test("a download shows its progress and stays busy in a list opened meanwhile", async () => {
  let progress: (p: { kind: "themes"; id: string; written: number; total: number }) => void = () => {};
  vi.spyOn(backend, "onPackProgress").mockImplementation((fn) => {
    progress = fn as typeof progress;
    return () => {};
  });
  let finish = () => {};
  vi.spyOn(backend, "installPack").mockReturnValue(new Promise<void>((r) => (finish = r)));
  mount();
  await press("Install Dusk");
  await vi.waitFor(() => expect(document.querySelector("progress")).not.toBeNull());
  progress({ kind: "themes", id: "dusk", written: 1, total: 4 });
  await vi.waitFor(() => expect(document.querySelector("progress")!.value).toBe(25));

  roots.splice(0).forEach((r) => r.unmount());
  document.body.replaceChildren();
  mount();
  await vi.waitFor(async () => expect((await button("Install Dusk")).disabled).toBe(true));
  have.themes = [themeFile("dusk", "1.1.0")];
  finish();
  await button("Remove Dusk");
});

test("the language dialog shows every command; Cancel and Esc install nothing", async () => {
  mount();
  await press("Install Python");
  const shown = await dialog();
  for (const c of commands) {
    expect(shown.textContent).toContain(c.label);
    expect(shown.textContent).toContain(c.command);
  }
  expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
  expect(shown.scrollTop).toBe(0); // the focused Cancel must not scroll the title away
  expect(shown.querySelector("h2")!.getBoundingClientRect().top).toBeGreaterThanOrEqual(shown.getBoundingClientRect().top);
  expect(document.activeElement?.textContent).toBe("Cancel");
  await press("Cancel", shown);
  await closed();

  await press("Install Python");
  await dialog();
  await userEvent.keyboard("{Escape}");
  await closed();
  expect(backend.installLanguagePack).not.toHaveBeenCalled();
});

test("confirming installs the shown language file; Update shows the commands again and Remove asks first", async () => {
  mount();
  await press("Install Python");
  await press("Install", await dialog());
  await vi.waitFor(() => expect(backend.installLanguagePack).toHaveBeenCalledWith("python", "shown-sha"));
  await vi.waitFor(() => expect(row("languages/python")).toContain("Installed v1.1.0"));

  have.languages = [language("1.0.0")];
  changed("languages");
  await press("Update Python");
  const update = await dialog();
  expect(update.textContent).toContain(commands[0].command);
  expect(update.querySelector("h2")?.textContent).toBe("Update Python 1.1.0?");
  await press("Update", update);
  await vi.waitFor(() => expect(backend.installLanguagePack).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(row("languages/python")).toContain("Installed v1.1.0"));

  await press("Remove Python");
  const ask = await dialog();
  expect(backend.removeLanguagePack).not.toHaveBeenCalled();
  await press("Remove", ask);
  await vi.waitFor(() => expect(backend.removeLanguagePack).toHaveBeenCalledWith("python"));
  await button("Install Python");
});

test("a refused preview and a failed language install say why and leave the button usable", async () => {
  vi.spyOn(backend, "previewLanguagePack").mockRejectedValueOnce(new Error("sha256 does not match"));
  vi.spyOn(backend, "installLanguagePack").mockRejectedValue(new Error("disk full"));
  mount();
  await press("Install Python");
  await vi.waitFor(() => expect(alert()).toContain("sha256 does not match"));
  expect(document.querySelector("dialog")).toBeNull();
  await vi.waitFor(async () => expect((await button("Install Python")).disabled).toBe(false));
  await press("Install Python");
  await press("Install", await dialog());
  await vi.waitFor(() => expect(alert()).toContain("disk full"));
  await vi.waitFor(async () => expect((await button("Install Python")).disabled).toBe(false));
});

test("a broken language pack shows its problem and can be removed", async () => {
  have.languages = [language("", "unknown field", "")];
  mount();
  await vi.waitFor(() => expect(row("languages/python")).toContain("unknown field"));
  await button("Update Python");
  await press("Remove Python");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(backend.removeLanguagePack).toHaveBeenCalledWith("python"));
});

test("long names leave the commands visible, and eight commands fit the default window", async () => {
  await page.viewport(1200, 800);
  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python ".repeat(400),
    version: "1.1.0",
    sha256: "shown-sha",
    commands,
  });
  mount();
  await press("Install Python");
  expect((await dialog()).querySelector("dl")!.clientHeight).toBeGreaterThanOrEqual(150);
  await userEvent.keyboard("{Escape}");
  await closed();

  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python",
    version: "1.1.0",
    sha256: "shown-sha",
    commands: Array.from({ length: 8 }, (_, i) => ({ label: `Command ${i}`, command: "pip install debugpy" })),
  });
  await press("Install Python");
  const list = (await dialog()).querySelector("dl")!;
  expect(list.scrollHeight).toBeLessThanOrEqual(list.clientHeight);
});

test("without the catalogue the installed packs stay removable, and Retry reads it again", async () => {
  have = { themes: [themeFile("dusk")], icons: [], languages: [language("1.1.0")], plugins: { mine: "a" } };
  vi.spyOn(backend, "packCatalog").mockRejectedValueOnce(new Error("offline"));
  mount();
  await vi.waitFor(() => expect(alert()).toContain("offline"));
  await vi.waitFor(() => expect(rows()).toEqual(["themes/dusk", "languages/python", "plugins/mine"]));
  await button("Remove Dusk");
  await press("Remove mine");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(backend.removePlugin).toHaveBeenCalledWith("mine"));
  await press("Retry");
  await button("Install Word count");
  expect(alert()).toBe("");
});

test("Reload plugins reads the folder again and reports a failure", async () => {
  mount();
  await listed();
  have.plugins = { added: "a" };
  await press("Reload plugins");
  expect(backend.reloadPlugins).toHaveBeenCalledTimes(1);
  await button("Remove added");
  vi.spyOn(backend, "reloadPlugins").mockRejectedValue(new Error("folder gone"));
  await press("Reload plugins");
  await vi.waitFor(() => expect(alert()).toContain("folder gone"));
});

test("removing the theme in use writes its defaults back and keeps the comments", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  setThemePacks(have.themes);
  settingsText = `// keep me\n{\n  "theme": "dusk",\n  "themeLight": "dusk",\n  "themeDark": "dusk",\n  "themeFollowsSystem": true\n}\n`;
  loadSettings(settingsText);
  mount();
  await press("Remove Dusk");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(backend.saveSettings).toHaveBeenCalled());
  expect(settingsText).toContain("// keep me");
  expect(settingsText).not.toContain("dusk");
  expect(settingsText).toContain('"themeFollowsSystem": true');
});

test("a theme that settings.json extends is not removed", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  setThemePacks(have.themes);
  loadSettings(`{ "themes": { "mine": { "extends": "dusk" } } }`);
  mount();
  await press("Remove Dusk");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(alert()).toContain('the theme "mine" in settings.json still extends it'));
  expect(backend.removeThemePack).not.toHaveBeenCalled();
});

test("removing the icon pack in use writes the built-ins back; a changed settings.json is reported", async () => {
  have.icons = [iconFile("glyphs", "1.1.0")];
  settingsText = `{\n  "iconPack": "glyphs"\n}\n`;
  loadSettings(settingsText);
  vi.spyOn(backend, "saveSettings").mockRejectedValue(new Error("settings.json changed meanwhile, try again"));
  mount();
  await press("Remove Glyphs");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(alert()).toContain("changed meanwhile"));
  expect(backend.saveSettings).toHaveBeenCalledWith(settingsText, expect.not.stringContaining("glyphs"));
});

test("a removal finishes although reading the list again fails", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  mount();
  await press("Remove Dusk");
  const ask = await dialog();
  vi.spyOn(backend, "installedLanguages").mockRejectedValue(new Error("unreadable"));
  await press("Remove", ask);
  await button("Install Dusk");
  expect(alert()).toContain("unreadable");
});

test("a settings.json changed during a removal is read again and its change stays", async () => {
  have.icons = [iconFile("glyphs", "1.1.0")];
  settingsText = `{\n  "iconPack": "glyphs"\n}\n`;
  vi.spyOn(backend, "saveSettings")
    .mockImplementationOnce(async () => {
      settingsText = `{\n  "iconPack": "glyphs",\n  "tabSize": 8\n}\n`;
      throw new Error("settings.json changed meanwhile");
    })
    .mockImplementation(async (_, next) => void (settingsText = next));
  mount();
  await press("Remove Glyphs");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(settingsText).not.toContain("glyphs"));
  expect(settingsText).toContain('"tabSize": 8');
  expect(alert()).toBe("");
});

test("a theme extension that is gone from the file no longer blocks the removal", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  setThemePacks(have.themes);
  loadSettings(`{ "themes": { "mine": { "extends": "dusk" } } }`); // the window's state; the file has no themes any more
  settingsText = "{}";
  mount();
  await press("Remove Dusk");
  await press("Remove", await dialog());
  await vi.waitFor(() => expect(backend.removeThemePack).toHaveBeenCalledWith("dusk"));
});

test("Cancel and a failed download leave the focus on the page", async () => {
  vi.spyOn(backend, "installPlugin").mockRejectedValue(new Error("offline"));
  mount();
  const install = await button("Install Word count");
  install.focus();
  await userEvent.keyboard("{Enter}");
  await press("Cancel", await dialog());
  await vi.waitFor(() => expect(document.activeElement).toBe(install));
  await userEvent.keyboard("{Enter}");
  await press("Install", await dialog());
  await vi.waitFor(() => expect(row("plugins/wordcount")).toContain("offline"));
  await vi.waitFor(() => expect(document.querySelector(".mk")!.contains(document.activeElement)).toBe(true));
});

test("the list works with the keyboard alone", async () => {
  mount();
  await listed();
  expect(document.activeElement).toBe(document.querySelector(".mk-search"));
  await userEvent.keyboard("dusk");
  await vi.waitFor(() => expect(rows()).toEqual(["themes/dusk"]));
  const install = await button("Install Dusk");
  for (let i = 0; i < 20 && document.activeElement !== install; i++) {
    await userEvent.keyboard("{Tab}");
  }
  expect(document.activeElement).toBe(install);
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}{ArrowDown}");
  expect(document.activeElement).toBe(install);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(backend.installPack).toHaveBeenCalledWith("themes", "dusk"));
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector(".mk-search")));
  // Escape leaves the field, so the window's chords work again
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(document.querySelector(".mk"));
});

test("the tab takes the focus only when it was asked to", async () => {
  const open = (focus: boolean) => {
    const el = document.body.appendChild(document.createElement("div"));
    const handle = viewerFor(MARKET)!.mount(el, { url: MARKET, onStatus() {} });
    if (focus) {
      handle.focus();
    }
    return { el, handle };
  };
  const other = document.body.appendChild(document.createElement("button"));
  other.focus();
  const restored = open(false);
  await vi.waitFor(() => expect(restored.el.querySelector("[data-pack]")).not.toBeNull());
  expect(document.activeElement).toBe(other);
  const asked = open(true);
  await vi.waitFor(() => expect(document.activeElement).toBe(asked.el.querySelector(".mk-search")));
  restored.handle.dispose();
  asked.handle.dispose();
  await vi.waitFor(() => expect(asked.el.querySelector(".mk")).toBeNull());
});

test("a theme card opens a preview with code and colours, and Use writes it to the settings", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  mount();
  await press("Preview Dusk");
  const d = await dialog();
  await vi.waitFor(() => expect(d.querySelector(".tg-app")).not.toBeNull());
  await press("Colors", d);
  await vi.waitFor(() => expect(d.querySelectorAll(".mk-swatch").length).toBeGreaterThan(0));
  await press("Use", d);
  await closed();
  expect(settingsText).toContain('"theme": "dusk"');
});

test("the Themes list filters by light and dark", async () => {
  have.themes = [themeFile("dusk", "1.1.0")];
  mount();
  await press("Themes");
  await press("Light");
  await vi.waitFor(() => expect(rows()).toEqual([]));
  await press("Dark");
  await vi.waitFor(() => expect(rows()).toEqual(["themes/dusk"]));
});

test("the preview steps through the cards and closes on a click outside it", async () => {
  have.themes = [themeFile("dusk", "1.1.0"), themeFile("noon", "1.0.0")];
  mount();
  await press("Preview Dusk");
  const d = await dialog();
  await vi.waitFor(() => expect(document.activeElement).toBe(d)); // no button looks selected
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(d.querySelector("h2")!.textContent).toBe("noon"));
  await press("Previous", d);
  await vi.waitFor(() => expect(d.querySelector("h2")!.textContent).toBe("Dusk"));
  await userEvent.click(d.querySelector("h2")!); // inside: stays
  expect(document.querySelector("dialog[open]")).not.toBeNull();
  await userEvent.click(d, { position: { x: -10, y: -10 }, force: true });
  await closed();
});

test("a plugin card runs the plugin on sample text", async () => {
  have.plugins = { wordcount: "new" };
  const run = vi.spyOn(backend, "runPlugin").mockImplementation(async (_, text) => ({ text: text.toUpperCase(), replace: true }));
  mount();
  await press("Preview Word count");
  const d = await dialog();
  const [input, output] = d.querySelectorAll("textarea");
  await vi.waitFor(() => expect(output.value).toContain("PEAR"));
  await userEvent.fill(input, "abc");
  await press("Run", d);
  await vi.waitFor(() => expect(output.value).toBe("ABC"));
  expect(run).toHaveBeenLastCalledWith("wordcount", "abc");
});

test("a pack that is ahead of the catalogue offers no update, 1.10 is newer than 1.9", async () => {
  have.themes = [themeFile("dusk", "1.2.0")];
  mount();
  await button("Remove Dusk");
  expect(row("themes/dusk")).not.toContain("available");

  roots.splice(0).forEach((r) => r.unmount());
  document.body.replaceChildren();
  have.themes = [themeFile("dusk", "1.9.0")];
  offered.themes = [offer("themes", "dusk", "Dusk", "1.10.0")];
  mount();
  await button("Update Dusk");
});

test("a plugin with a readme shows it on a click on the card, installed or not, without raw HTML", async () => {
  offered.plugins[0].readme = { url: "u", sha256: "r", size: 1 };
  const read = vi.spyOn(backend, "pluginReadme").mockResolvedValue("# Counting\n\n<img src=x> ![pic](https://x/y.png)");
  mount();
  await listed();
  await userEvent.click(document.querySelector('[data-pack="plugins/wordcount"] .mk-desc')!);
  const d = await dialog();
  await vi.waitFor(() => expect(d.querySelector(".mk-readme h1")?.textContent).toBe("Counting"));
  expect(d.querySelector(".mk-readme img")).toBeNull();
  expect(read).toHaveBeenCalledWith("wordcount");
});

test("a readme that cannot be read says why, and an installed plugin can still be tried", async () => {
  offered.plugins[0].readme = { url: "u", sha256: "r", size: 1 };
  have.plugins = { wordcount: "new" };
  vi.spyOn(backend, "pluginReadme").mockRejectedValue(new Error("offline"));
  vi.spyOn(backend, "runPlugin").mockResolvedValue({ text: "3 words", replace: false });
  mount();
  await press("Preview Word count");
  const d = await dialog();
  await vi.waitFor(() => expect(alert()).toContain("offline"));
  await press("Try", d);
  await vi.waitFor(() => expect(d.querySelectorAll("textarea")).toHaveLength(2));
});

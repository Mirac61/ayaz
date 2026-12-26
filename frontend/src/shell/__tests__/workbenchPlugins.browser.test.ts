import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import type { Info } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { notify } from "../../core/notifications";
import { Workbench } from "../Workbench";
import { Commands } from "../../core/commands";
import { isMac } from "../../core/keymap";
import { MARKET_EVENT } from "../marketWish";
import { settingsDraft } from "../pages";

const { backend } = vi.hoisted(() => {
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [{ name: "src", dir: true }],
    src: [
      { name: "a.ts", dir: false },
      { name: "b.ts", dir: false },
    ],
  };
  const files = {
    list: vi.fn(async (dir: string) => listed[dir] ?? []),
    readText: vi.fn(async (path: string) => ({ path, content: "", mtime: 1 })),
    find: vi.fn(async () => []),
    swaps: vi.fn(async () => []),
    swapRemove: vi.fn(async () => {}),
    gitStatus: vi.fn(async () => ({})),
    gitDetailedStatus: vi.fn(async () => []),
    gitBranch: vi.fn(async () => ""),
    gitUpstream: vi.fn(async () => ({ ahead: 0, behind: 0 })),
    gitHead: vi.fn(async () => ({ tracked: false, text: "" })),
    gitIndex: vi.fn(async () => ({ tracked: false, text: "" })),
    writeNew: vi.fn(async () => {}),
    create: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
  };
  const off = () => () => {};
  return {
    backend: {
      files: vi.fn(() => files),
      setTitle: vi.fn(async () => {}),
      setAppearance: vi.fn(async () => {}),
      copy: vi.fn(async () => {}),
      closeWindow: vi.fn(async () => {}),
      minimiseWindow: vi.fn(async () => {}),
      toggleMaximiseWindow: vi.fn(async () => {}),
      isMaximisedWindow: vi.fn(async () => false),
      requestCloseWindow: vi.fn(async () => {}),
      onWindowMaximised: vi.fn(off),
      keymap: vi.fn(async () => '[{ "keys": "<Space>zz", "command": "plugin.x" }]'),
      runPluginIn: vi.fn(async () => ({ text: "ran", replace: false, needsRead: false, sum: "" })),
      settings: vi.fn(async () => ""),
      snippets: vi.fn(async () => ""),
      folderSummary: vi.fn(async () => ({ repo: false })),
      hasTool: vi.fn(async () => false),
      waitDone: vi.fn(async () => {}),
      takeOpen: vi.fn(async () => null),
      // slower than keymap(), so a keymap read that does not wait for the plugins rejects the binding
      plugins: vi.fn(() => new Promise<string[]>((done) => setTimeout(() => done(["x"]), 50))),
      uiPlugins: vi.fn(async () => []),
      pluginManifests: vi.fn(async function (this: { plugins(): Promise<string[]> }) {
        return Object.fromEntries((await this.plugins()).map((n) => [n, { commands: null }]));
      }),
      pluginSums: vi.fn(async () => ({})),
      reloadPlugins: vi.fn(async () => {}),
      themePacks: vi.fn(async () => []),
      iconPacks: vi.fn(async () => []),
      installedLanguages: vi.fn(async () => []),
      onPackProgress: vi.fn(off),
      packCatalog: vi.fn(async () => ({
        version: 1,
        themes: [],
        icons: [],
        plugins: [],
        languages: ["python", "rust"].map((id) => ({
          id,
          name: id,
          version: "1.0.0",
          author: "a",
          description: "",
          kind: "languages",
          file: { url: "u", sha256: "s", size: 1 },
          preview: null,
        })),
      })),
      onLspStatus: vi.fn(off),
      onConfigChanged: vi.fn(off),
      onFsChanged: vi.fn(off),
      onDropProgress: vi.fn(off),
      onDropped: vi.fn(off),
      onGitChanged: vi.fn(off),
      onOpen: vi.fn(off),
      onMarkdownDropped: vi.fn(off),
      onCloseRequest: vi.fn(off),
      onUpdateAvailable: vi.fn(off),
      onUpdateProgress: vi.fn(off),
      onUpdateReady: vi.fn(off),
      onUpdateError: vi.fn(off),
      checkUpdate: vi.fn(async () => null),
      downloadAndInstallUpdate: vi.fn(async () => {}),
      restartApp: vi.fn(async () => {}),
    },
  };
});

vi.mock("../../core/backend", () => ({ backend }));

const ws: Info = { id: "w", name: "ayaz", root: "/ws" };
let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
});

function mount(initial?: string): HTMLElement {
  loadSettings('{"onboarded": true, "vim": false}');
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(Workbench, { ws, onSwitch() {}, initial }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

test("a plugin is a command and keymap.json may bind it", async () => {
  const fail = vi.spyOn(notify, "fail");
  const registered = vi.spyOn(Commands.prototype, "register");
  mount();
  await vi.waitFor(() => expect(backend.keymap).toHaveBeenCalled());
  expect(registered.mock.calls.flat().map((c) => c.title)).toContain("Plugin: x");
  await new Promise((r) => setTimeout(r, 50));
  expect(fail).not.toHaveBeenCalled();
});

test("a reload of the plugins puts an added one into the commands and takes a removed one out", async () => {
  const registered = vi.spyOn(Commands.prototype, "register");
  const listed = vi.spyOn(Commands.prototype, "list");
  mount();
  await vi.waitFor(() => expect(backend.keymap).toHaveBeenCalled());
  backend.plugins.mockResolvedValue(["added"]);
  for (const [fn] of backend.onConfigChanged.mock.calls as unknown as [(file: string) => void][]) {
    fn("plugins");
  }
  await vi.waitFor(() => expect(registered.mock.calls.flat().map((c) => c.title)).toContain("Plugin: added"));
  const titles = () => (listed.mock.results[listed.mock.results.length - 1]!.value as { title: string }[]).map((c) => c.title);
  await vi.waitFor(() => expect(titles()).toContain("Plugin: added"));
  expect(titles()).not.toContain("Plugin: x");
  expect(titles()).toContain("Open marketplace");
});

const marketTab = (host: HTMLElement) =>
  vi.waitFor(() => {
    const tab = [...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.includes("Marketplace"));
    expect(tab, "the marketplace tab").toBeTruthy();
    expect(host.querySelector(".mk-search")).not.toBeNull();
  });
const marketRows = (host: HTMLElement) => [...host.querySelectorAll("[data-pack]")].map((r) => r.getAttribute("data-pack"));
const tree = async (host: HTMLElement) => {
  await vi.waitFor(() => expect(host.querySelector('[role="treeitem"]')).not.toBeNull());
  await new Promise((r) => setTimeout(r, 100)); // the keymap follows the plugins
  (host.querySelector('[role="tree"]') as HTMLElement).focus();
};

test("a key of a removed plugin says so, and Open marketplace opens the tab", async () => {
  const fail = vi.spyOn(notify, "fail");
  fail.mockClear();
  backend.plugins.mockResolvedValue([]);
  const registered = vi.spyOn(Commands.prototype, "register");
  registered.mockClear();
  const host = mount();
  await tree(host);
  await userEvent.keyboard(" zz");
  await vi.waitFor(() => expect(fail.mock.calls.flat().join()).toContain("plugin.x"));
  const open = registered.mock.calls.flat().find((c) => c.id === "extensions.open")!;
  await open.run();
  await marketTab(host);
});

test("Cmd/Ctrl+Shift+X opens the marketplace tab", async () => {
  const host = mount();
  await tree(host);
  await userEvent.keyboard(isMac ? "{Meta>}{Shift>}x{/Shift}{/Meta}" : "{Control>}{Shift>}x{/Shift}{/Control}");
  await marketTab(host);
  await vi.waitFor(() => expect(marketRows(host)).toHaveLength(2));
});

test("Space x opens the marketplace tab", async () => {
  const host = mount();
  await tree(host);
  await userEvent.keyboard(" x");
  await marketTab(host);
});

test("the Settings window's Get more opens the marketplace tab", async () => {
  const host = mount();
  await tree(host);
  window.dispatchEvent(new Event(MARKET_EVENT));
  await marketTab(host);
});

test("the pack hint's button opens the marketplace on the language of the file", async () => {
  const warn = vi.spyOn(notify, "warn");
  const hint = () => warn.mock.calls.find((c) => c[2]?.label === "Get the Python pack");
  const host = mount("src/a.py");
  await vi.waitFor(() => expect(hint()).toBeTruthy());
  hint()![2]!.run();
  await marketTab(host);
  await vi.waitFor(() => expect(marketRows(host)).toEqual(["languages/python"]));
});

test("closing the window asks once about unsaved Settings", async () => {
  const fail = vi.spyOn(notify, "fail");
  backend.closeWindow.mockClear();
  backend.onCloseRequest.mockClear();
  await tree(mount());
  const [, close] = backend.onCloseRequest.mock.calls[backend.onCloseRequest.mock.calls.length - 1] as unknown as [
    string,
    () => void,
  ];
  settingsDraft.dirty = true;
  try {
    close();
    await vi.waitFor(() => expect(fail.mock.calls.flat().join()).toContain('Unsaved changes in "Settings"'));
    expect(backend.closeWindow).not.toHaveBeenCalled();
    close();
    await vi.waitFor(() => expect(backend.closeWindow).toHaveBeenCalledTimes(1));
  } finally {
    settingsDraft.dirty = false;
  }
});

test("a manifest that takes long does not hold up keymap.json, and its commands arrive later", async () => {
  const registered = vi.spyOn(Commands.prototype, "register");
  registered.mockClear();
  backend.keymap.mockClear();
  backend.plugins.mockResolvedValue(["x"]);
  let answer: (manifests: unknown) => void = () => {};
  backend.pluginManifests.mockImplementationOnce((() => new Promise((done) => (answer = done))) as never);
  mount();
  await vi.waitFor(() => expect(backend.keymap).toHaveBeenCalledTimes(1));
  answer({ x: { commands: [{ id: "go", title: "Go" }] } });
  await vi.waitFor(() => expect(registered.mock.calls.flat().map((c) => c.title)).toContain("Plugin: x: Go"));
  await vi.waitFor(() => expect(backend.keymap).toHaveBeenCalledTimes(2));
});

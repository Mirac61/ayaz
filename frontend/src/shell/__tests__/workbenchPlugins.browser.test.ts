import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import type { Info } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { notify } from "../../core/notifications";
import { Workbench } from "../Workbench";
import { Commands } from "../../core/commands";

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
      keymap: vi.fn(async () => '[{ "keys": "<Space>zz", "command": "plugin.x" }]'),
      runPlugin: vi.fn(async () => ({ text: "ran", replace: false })),
      settings: vi.fn(async () => ""),
      snippets: vi.fn(async () => ""),
      folderSummary: vi.fn(async () => ({ repo: false })),
      hasTool: vi.fn(async () => false),
      waitDone: vi.fn(async () => {}),
      takeOpen: vi.fn(async () => null),
      // slower than keymap(), so a keymap read that does not wait for the plugins rejects the binding
      openSettings: vi.fn(async () => {}),
      plugins: vi.fn(() => new Promise<string[]>((done) => setTimeout(() => done(["x"]), 50))),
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
  expect(titles()).toContain("Open extensions");
});

test("a key of a removed plugin says so, and Open extensions asks for them and opens Settings", async () => {
  const fail = vi.spyOn(notify, "fail");
  fail.mockClear();
  backend.plugins.mockResolvedValue([]);
  const registered = vi.spyOn(Commands.prototype, "register");
  registered.mockClear();
  const host = mount();
  await vi.waitFor(() => expect(host.querySelector('[role="treeitem"]')).not.toBeNull());
  await new Promise((r) => setTimeout(r, 100));
  (host.querySelector('[role="tree"]') as HTMLElement).focus();
  await userEvent.keyboard(" zz");
  await vi.waitFor(() => expect(fail.mock.calls.flat().join()).toContain("plugin.x"));
  const open = registered.mock.calls.flat().find((c) => c.id === "extensions.open")!;
  await open.run();
  expect(localStorage.getItem("ayaz.extensions")).toBe("1");
  expect(backend.openSettings).toHaveBeenCalled();
});

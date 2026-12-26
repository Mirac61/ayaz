import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Info } from "../../core/backend";
import { serverFor } from "../../lang/registry";
import { setLanguagePacks } from "../../lang/packs";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";
import App from "../../App";
import { loadSettings } from "../../core/settings";
import { Workbench } from "../Workbench";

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
      keymap: vi.fn(async () => ""),
      settings: vi.fn(async () => ""),
      snippets: vi.fn(async () => ""),
      folderSummary: vi.fn(async () => ({ repo: false })),
      hasTool: vi.fn(async () => false),
      waitDone: vi.fn(async () => {}),
      takeOpen: vi.fn(async () => null),
      onLspStatus: vi.fn(off),
      onConfigChanged: vi.fn(off),
      stream: vi.fn(() => ({ readyState: 0, send: () => {}, close: () => {} })),
      iconPacks: vi.fn(async () => []),
      plugins: vi.fn(async () => []),
      pluginManifests: vi.fn(async () => ({})),
      uiPlugins: vi.fn(async () => []),
      themePacks: vi.fn(async () => []),
      installedLanguages: vi.fn(async (): Promise<unknown[]> => []),
      spikeMode: vi.fn(async () => ""),
      ready: vi.fn(),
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
vi.mock("../Shell", () => ({ Shell: () => null }));
vi.mock("../ReconnectBanner", () => ({ ReconnectBanner: () => null }));

const ws: Info = { id: "w", name: "ayaz", root: "/ws" };
let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  setLanguagePacks([]);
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

test("App follows an install with no folder open", async () => {
  const fns: ((file: "languages") => void)[] = [];
  backend.onConfigChanged.mockImplementation(((fn: (file: "languages") => void) => (fns.push(fn), () => {})) as never);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(App));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(fns.length).toBeGreaterThan(0));
  expect(serverFor("a.py")).toBeUndefined();
  backend.installedLanguages.mockResolvedValue([PYTHON_PACK]);
  fns.forEach((f) => f("languages"));
  await vi.waitFor(() => expect(serverFor("a.py")).toEqual(["python", "pyright"]));
});

test("an open Workbench rebuilds an open .py when the pack list changes", async () => {
  backend.files().readText.mockImplementation(async (path: string) => ({ path, content: "def test_a(): pass", mtime: 1 }));
  const host = mount("test_a.py");
  // the file's own editor, built without the pack: the empty one before it has a .cm-content too
  await vi.waitFor(() => expect(host.querySelector(".cm-content")?.textContent).toContain("def test_a"));
  expect(host.querySelector(".cm-testgutter")).toBeNull();
  setLanguagePacks([PYTHON_PACK]);
  await vi.waitFor(() => expect(host.querySelector(".cm-testgutter")).not.toBeNull());
});

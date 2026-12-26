import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Info } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { REVEAL_EVENT } from "../../editor/breadcrumb";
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
      plugins: vi.fn(async () => []),
      pluginManifests: vi.fn(async () => ({})),
      uiPlugins: vi.fn(async () => []),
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

test("a breadcrumb reveal switches from the Git tab to the tree and selects the path", async () => {
  localStorage.clear();
  localStorage.setItem("ayaz.sidebar", "on");
  const host = mount();
  const workbench = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".workbench");
    expect(el).not.toBeNull();
    return el!;
  });
  const aside = workbench.querySelector<HTMLElement>(".sidebar")!;
  expect(aside.hidden).toBe(false);

  aside.querySelector<HTMLButtonElement>(".sidebar-tab.git")!.click();
  await vi.waitFor(() => expect(aside.querySelector(".sidebar-tab.git.active")).not.toBeNull());
  expect(aside.querySelector(".tree")).toBeNull();

  document.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { ws: ws.id, path: "src/a.ts" } }));
  await vi.waitFor(() => expect(aside.querySelector(".sidebar-tab.files.active")).not.toBeNull());
  await vi.waitFor(() => expect(aside.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("a.ts"));
});

test("a breadcrumb reveal opens a hidden sidebar, showing the tree at the path", async () => {
  localStorage.clear();
  localStorage.setItem("ayaz.sidebar", "off");
  const host = mount("missing.ts");
  const workbench = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".workbench");
    expect(el).not.toBeNull();
    return el!;
  });
  const aside = workbench.querySelector<HTMLElement>(".sidebar")!;
  expect(aside.hidden).toBe(true);

  document.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { ws: ws.id, path: "src/b.ts" } }));
  await vi.waitFor(() => expect(aside.hidden).toBe(false));
  await vi.waitFor(() => expect(aside.querySelector(".tree-row.cursor .tree-name")?.textContent).toBe("b.ts"));
});

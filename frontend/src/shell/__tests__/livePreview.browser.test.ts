import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Files, Info } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { mountComponent } from "../../viewers/component";
import { previewCommands, type PreviewOps } from "../commands/preview";
import type { Ctx } from "../commands/context";
import { Workbench } from "../Workbench";
import "../../theme/tokens.css";
import "../../ui/ui.css";
import "../shell.css";

const { backend, files } = vi.hoisted(() => {
  const listed: Record<string, { name: string; dir: boolean }[]> = {
    "": [
      { name: "Button.tsx", dir: false },
      { name: "Card.jsx", dir: false },
      { name: "Card.vue", dir: false },
      { name: "main.go", dir: false },
    ],
  };
  const files = {
    list: vi.fn(async (dir: string) => listed[dir] ?? []),
    readText: vi.fn(async (path: string) => ({ path, content: "export const save = 1;", mtime: 1 })),
    find: vi.fn(async () => []),
    swaps: vi.fn(async () => []),
    swapRemove: vi.fn(async () => {}),
    gitStatus: vi.fn(async () => ({})),
    gitDetailedStatus: vi.fn(async () => []),
    gitBranch: vi.fn(async () => ""),
    gitUpstream: vi.fn(async () => ({ ahead: 0, behind: 0 })),
    gitHead: vi.fn(async () => ({ tracked: false, text: "" })),
    gitIndex: vi.fn(async () => ({ tracked: false, text: "" })),
    previewTrusted: vi.fn(async () => false),
    previewTrust: vi.fn(async () => {}),
    previewStart: vi.fn(async () => "about:blank"),
  };
  const off = () => () => {};
  const backend: Record<string, unknown> = { files: () => files };
  for (const name of ["setTitle", "setAppearance", "copy", "closeWindow", "waitDone", "restartApp", "downloadAndInstallUpdate"]) {
    backend[name] = async () => {};
  }
  for (const name of ["keymap", "snippets"]) {
    backend[name] = async () => "";
  }
  backend.plugins = async () => [];
  backend.installedLanguages = async () => [];
  backend.settings = async () => '{"onboarded": true, "vim": false}';
  backend.folderSummary = async () => ({ repo: false });
  backend.hasTool = async () => false;
  // opening a .tsx starts its language server; this one never connects
  backend.stream = () => ({ readyState: 0, send() {}, close() {}, addEventListener() {}, removeEventListener() {} });
  backend.takeOpen = async () => null;
  backend.checkUpdate = async () => null;
  for (const name of [
    "onLspStatus",
    "onConfigChanged",
    "onFsChanged",
    "onDropProgress",
    "onDropped",
    "onGitChanged",
    "onOpen",
    "onMarkdownDropped",
    "onCloseRequest",
    "onUpdateAvailable",
    "onUpdateProgress",
    "onUpdateReady",
    "onUpdateError",
  ]) {
    backend[name] = off;
  }
  return { backend, files };
});

vi.mock("../../core/backend", () => ({ backend }));

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup.splice(0)) {
    c();
  }
  vi.clearAllMocks();
  localStorage.clear();
});

const host = () => {
  const el = document.body.appendChild(document.createElement("div"));
  el.style.cssText = "width:1200px;height:700px";
  cleanup.push(() => el.remove());
  return el;
};

test("the tree menu asks for trust once, then opens the preview beside the code, which keeps the focus", async () => {
  loadSettings('{"onboarded": true, "vim": false}');
  localStorage.setItem("ayaz.sidebar", "on");
  const el = host();
  const root = createRoot(el);
  const ws: Info = { id: "w", name: "ayaz", root: "/ws" };
  root.render(createElement(Workbench, { ws, onSwitch: () => {} }));

  const row = (name: string) => [...el.querySelectorAll<HTMLElement>(".tree-row")].find((r) => r.textContent?.includes(name));
  const menuLabels = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const openMenu = async (name: string) => {
    await vi.waitFor(() => expect(row(name)).toBeDefined());
    row(name)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(menuLabels().length).toBeGreaterThan(0));
  };

  await openMenu("main.go");
  expect(menuLabels().some((i) => i.textContent?.includes("Live Preview"))).toBe(false);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  row("Button.tsx")!.click();
  await vi.waitFor(() => expect(el.querySelector(".cm-content")?.textContent).toContain("save = 1"));
  for (const name of ["Card.jsx", "Card.vue"]) {
    await openMenu(name);
    expect(menuLabels().some((i) => i.textContent?.includes("Live Preview"))).toBe(true);
    document.querySelector(".ui-backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await vi.waitFor(() => expect(menuLabels()).toHaveLength(0));
  }
  await openMenu("Button.tsx");
  menuLabels()
    .find((i) => i.textContent?.includes("Live Preview"))!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  await vi.waitFor(() => expect(document.querySelector(".picker")?.textContent).toContain("Trust this project?"));
  document
    .querySelector<HTMLInputElement>(".picker input")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector(".picker")).toBeNull());
  expect(files.previewTrust).not.toHaveBeenCalled();
  expect(files.previewStart).not.toHaveBeenCalled();
  expect(el.querySelector(".component-preview")).toBeNull();
  await openMenu("Button.tsx");
  menuLabels()
    .find((i) => i.textContent?.includes("Live Preview"))!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  await vi.waitFor(() => expect(document.querySelector(".picker")?.textContent).toContain("Trust this project?"));
  expect(files.previewStart).not.toHaveBeenCalled();
  const input = document.querySelector<HTMLInputElement>(".picker input")!;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(el.querySelector<HTMLIFrameElement>(".component-preview-frame")?.hidden).toBe(false));
  expect(files.previewTrust).toHaveBeenCalledWith("Button.tsx");
  expect(files.previewStart).toHaveBeenCalledWith("Button.tsx");
  const code = el.querySelector<HTMLElement>(".cm-editor")!;
  const preview = el.querySelector<HTMLElement>(".component-preview")!;
  expect(preview.getBoundingClientRect().left).toBeGreaterThan(code.getBoundingClientRect().left);
  await vi.waitFor(() => expect(document.activeElement?.closest(".cm-editor")).not.toBeNull());
  // the code stays where it was
  expect(code.textContent).toContain("save = 1");

  // again while it is on screen: the server is asked again (it may have died), in the same pane
  files.previewTrusted.mockResolvedValueOnce(true);
  await openMenu("Button.tsx");
  menuLabels()
    .find((i) => i.textContent?.includes("Live Preview"))!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  await vi.waitFor(() => expect(files.previewStart).toHaveBeenCalledTimes(2));
  expect(el.querySelectorAll(".component-preview")).toHaveLength(1);

  // a restart must not run the project's config by itself: the session keeps the file, not the preview
  root.unmount();
  const saved = Object.values(localStorage).join();
  expect(saved).toContain("Button.tsx");
  expect(saved).not.toContain("component://");
});

test("the preview tab's context menu copies the component file, not its component:// URL", async () => {
  loadSettings('{"onboarded": true, "vim": false}');
  localStorage.setItem("ayaz.sidebar", "on");
  files.previewTrusted.mockResolvedValueOnce(true);
  const copy = vi.spyOn(backend as unknown as { copy: () => Promise<void> }, "copy").mockResolvedValue(undefined);
  const el = host();
  const root = createRoot(el);
  const ws: Info = { id: "w", name: "ayaz", root: "/ws" };
  root.render(createElement(Workbench, { ws, onSwitch: () => {} }));
  cleanup.push(() => root.unmount());

  const row = (name: string) => [...el.querySelectorAll<HTMLElement>(".tree-row")].find((r) => r.textContent?.includes(name));
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.includes(label));
  await vi.waitFor(() => expect(row("Button.tsx")).toBeDefined());
  row("Button.tsx")!.click();
  await vi.waitFor(() => expect(el.querySelector(".cm-content")?.textContent).toContain("save = 1"));
  row("Button.tsx")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(menuItem("Live Preview")).toBeDefined());
  menuItem("Live Preview")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  await vi.waitFor(() => expect(el.querySelector(".component-preview-frame")).not.toBeNull());

  // the preview tab carries the LIVE badge; its path is component://Button.tsx
  const previewTab = [...el.querySelectorAll<HTMLElement>(".tab")].find(
    (t) => t.querySelector(".tab-preview-badge")?.textContent === "LIVE",
  );
  expect(previewTab).toBeDefined();
  previewTab!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(menuItem("Copy relative path")).toBeDefined());
  menuItem("Copy relative path")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  await vi.waitFor(() => expect(copy).toHaveBeenCalledWith("Button.tsx"));
});

function command(overrides: Partial<Record<keyof Files, unknown>> = {}) {
  const fail = vi.fn();
  const setPicker = vi.fn();
  const openLive = vi.fn();
  const ctx = {
    ed: { current: () => ({ path: "Button.tsx" }) },
    files: { ...files, ...overrides },
    fail,
    setPicker,
  } as unknown as Ctx;
  const run = previewCommands(ctx, { openLive } as unknown as PreviewOps).find((c) => c.id === "view.livePreview")!.run;
  return { run, fail, setPicker, openLive };
}

test("on a file that is no component it says so instead of opening a tab", async () => {
  const c = command();
  await c.run("main.go");
  expect(c.fail).toHaveBeenCalledWith("Live Preview is for .tsx, .jsx and .vue files");
  expect(c.openLive).not.toHaveBeenCalled();
});

test("without a pick in the trust dialog nothing is trusted or started; a trusted project opens at once", async () => {
  const untrusted = command();
  await untrusted.run();
  expect(untrusted.setPicker).toHaveBeenCalledOnce();
  expect(untrusted.openLive).not.toHaveBeenCalled();
  expect(files.previewTrust).not.toHaveBeenCalled();

  const trusted = command({ previewTrusted: async () => true });
  await trusted.run();
  expect(trusted.setPicker).not.toHaveBeenCalled();
  expect(trusted.openLive).toHaveBeenCalledWith("Button.tsx");

  const broken = command({ previewTrusted: async () => Promise.reject(new Error("no vite.config found")) });
  await broken.run();
  expect(broken.fail).toHaveBeenCalledWith("no vite.config found");
});

test("a failed start shows why, and Retry starts again", async () => {
  const startPreview = vi.fn().mockRejectedValueOnce(new Error("preview did not start")).mockResolvedValue("about:blank");
  const el = host();
  const view = mountComponent(el, { url: "", onStatus: () => {}, startPreview });
  cleanup.push(() => view.dispose());
  await vi.waitFor(() => expect(el.textContent).toContain("preview did not start"));
  expect(view.status()).toBe("live preview: failed");
  el.querySelector<HTMLButtonElement>(".component-preview-retry")!.click();
  await vi.waitFor(() => expect(view.status()).toBe("live preview: ready"));
  expect(document.activeElement).toBe(el.querySelector(".component-preview"));
  expect(el.querySelector<HTMLIFrameElement>("iframe")!.getAttribute("sandbox")).toBe(
    "allow-scripts allow-forms allow-modals allow-same-origin",
  );
});

test("a pane closed while the server starts stays quiet, whatever the start ends with", async () => {
  for (const fails of [false, true]) {
    let settle!: () => void;
    const startPreview = () =>
      new Promise<string>((resolve, reject) => {
        settle = () => (fails ? reject(new Error("late")) : resolve("about:blank"));
      });
    const el = host();
    const onStatus = vi.fn();
    const view = mountComponent(el, { url: "", onStatus, startPreview });
    const frame = el.querySelector<HTMLIFrameElement>("iframe")!;
    view.dispose();
    onStatus.mockClear();
    settle();
    await new Promise((r) => setTimeout(r, 20));
    expect(onStatus).not.toHaveBeenCalled();
    expect(frame.getAttribute("src")).toBeNull();
  }
});

test("props are applied with Cmd+Enter, invalid text reloads nothing, and the value survives closing the tab", async () => {
  const el = host();
  const startPreview = async () => "http://127.0.0.1:9/__ayaz_preview?file=UserCard.tsx";
  const ctx = { url: "/fs/w/component%3A//UserCard.tsx", onStatus: () => {}, startPreview };
  const mount = async () => {
    const view = mountComponent(el, ctx);
    cleanup.push(() => view.dispose());
    await vi.waitFor(() => expect(view.status()).toBe("live preview: ready"));
    return view;
  };
  const view = await mount();
  const frame = () => el.querySelector<HTMLIFrameElement>("iframe")!;
  const field = () => el.querySelector<HTMLTextAreaElement>("textarea")!;
  const submit = (text: string) => {
    field().value = text;
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
  };
  const props = () => new URL(frame().src).searchParams.get("props");

  submit('{"name": "Ada"}');
  expect(props()).toBe('{"name":"Ada"}');
  submit("{oops");
  expect(props()).toBe('{"name":"Ada"}');
  expect(el.querySelector('[role="alert"]')!.textContent).toContain("Not valid JSON");

  view.dispose();
  await mount();
  expect(field().value).toBe('{"name": "Ada"}');
  expect(el.querySelector("details")!.open).toBe(true);
  expect(props()).toBe('{"name":"Ada"}');
});

test("props applied while the server still starts are in the first page it shows", async () => {
  let ready!: (url: string) => void;
  const el = host();
  const view = mountComponent(el, {
    url: "/fs/w/component%3A//Early.tsx",
    onStatus: () => {},
    startPreview: () => new Promise<string>((resolve) => (ready = resolve)),
  });
  cleanup.push(() => view.dispose());
  const field = el.querySelector<HTMLTextAreaElement>("textarea")!;
  field.value = '{"n": 1}';
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  ready("http://127.0.0.1:9/__ayaz_preview?file=Early.tsx");
  await vi.waitFor(() => expect(view.status()).toBe("live preview: ready"));
  expect(new URL(el.querySelector<HTMLIFrameElement>("iframe")!.src).searchParams.get("props")).toBe('{"n":1}');
});

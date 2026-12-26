import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Files, Info } from "../../core/backend";
import { loadSettings } from "../../core/settings";
import { mountComponent } from "../../viewers/component";
import { previewCommands, type PreviewOps } from "../commands/preview";
import type { Ctx } from "../commands/context";
import { Editors } from "../editors";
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
    readText: vi.fn(async (path: string) => ({
      path,
      content: path === "main.go" ? "package main" : "export const save = 1;\nexport function Card() {}",
      mtime: 1,
    })),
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
  for (const name of [
    "setTitle",
    "setAppearance",
    "copy",
    "closeWindow",
    "minimiseWindow",
    "toggleMaximiseWindow",
    "requestCloseWindow",
    "waitDone",
    "restartApp",
    "downloadAndInstallUpdate",
  ]) {
    backend[name] = async () => {};
  }
  backend.isMaximisedWindow = async () => false;
  for (const name of ["keymap", "snippets"]) {
    backend[name] = async () => "";
  }
  backend.plugins = async () => [];
  backend.pluginManifests = async () => ({});
  backend.uiPlugins = async () => [];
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
    "onWindowMaximised",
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
  files.previewTrusted.mockResolvedValue(false);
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
  // one row of tabs above the code, not a second name line under the title bar
  await vi.waitFor(() => expect(code.parentElement!.querySelector<HTMLElement>(":scope > .pane-name")!.offsetParent).toBeNull());
  const preview = el.querySelector<HTMLElement>(".component-preview")!;
  const above = code.getBoundingClientRect(),
    below = preview.getBoundingClientRect();
  expect(below.top).toBeGreaterThan(above.bottom - 1);
  expect(below.width).toBeCloseTo(above.width, -1);
  expect(below.height).toBeLessThan(above.height / 2);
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

  // the pane follows the height the page reports, between a quarter and three quarters; other windows are ignored
  const share = () =>
    el.querySelector<HTMLElement>(".component-preview")!.closest<HTMLElement>("[data-pane]")!.offsetHeight /
    el.querySelector<HTMLElement>("[data-pane]")!.parentElement!.offsetHeight;
  const report = (ayazPreviewHeight: number, source: Window | null) =>
    window.dispatchEvent(new MessageEvent("message", { data: { ayazPreviewHeight }, source }));
  const own = () => el.querySelector<HTMLIFrameElement>(".component-preview-frame")!.contentWindow;
  const small = share();
  report(5000, window);
  await new Promise((r) => setTimeout(r, 30));
  expect(share()).toBeCloseTo(small, 2);
  report(5000, own());
  await vi.waitFor(() => expect(share()).toBeGreaterThan(0.65));
  report(20, own());
  await vi.waitFor(() => expect(share()).toBeCloseTo(small, 1));
  // two messages in the same tick: the second measures the pane the first one sized
  report(300, own());
  report(300, own());
  await new Promise((r) => setTimeout(r, 50));
  expect(el.querySelector<HTMLElement>(".component-preview")!.closest<HTMLElement>("[data-pane]")!.offsetHeight).toBeLessThan(
    360,
  ); // 300 of content and the tab bar, not scaled twice

  // the background: none at first, a picked color stays, the reset takes it away
  const swatch = el.querySelector<HTMLInputElement>(".tabbar.pane-bar .tab-bg")!;
  const behind = () => el.querySelector<HTMLIFrameElement>(".component-preview-frame")!.style.background;
  expect(swatch.hasAttribute("data-unset")).toBe(true);
  swatch.value = "#ff0000";
  swatch.dispatchEvent(new Event("input"));
  expect(behind()).toBe("rgb(255, 0, 0)");
  expect(localStorage.getItem("ayaz.preview.background")).toBe("#ff0000");
  el.querySelector<HTMLButtonElement>(".tabbar.pane-bar .tab-bg-none")!.click();
  expect(behind()).toBe("");

  // the tab bar of the preview holds the props button
  const toggle = el.querySelector<HTMLButtonElement>(".tabbar.pane-bar .tab-props")!;
  expect(el.querySelector(".tabbar.pane-bar .tab-plus, .tabbar.pane-bar .pane-close")).toBeNull();
  const field = () => el.querySelector<HTMLInputElement>(".component-preview input")!;
  expect(el.querySelectorAll(".tabbar.pane-bar .tab")).toHaveLength(1);
  expect(field().offsetParent).toBeNull();
  toggle.click();
  expect(el.querySelector(".tabbar.pane-bar .tab-props")!.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(field());

  // the preview follows the component being edited, in the same tab, without taking the focus
  const open = async (name: string) => {
    row(name)!.click();
    await vi.waitFor(() => expect(document.activeElement?.closest(".cm-editor")).not.toBeNull());
  };
  const liveTabs = () => [...el.querySelectorAll<HTMLElement>(".tabbar.pane-bar .tab")].map((t) => t.title);
  files.previewTrusted.mockResolvedValue(true);
  // the focus is still in the preview: the file goes to the code pane
  await open("Card.jsx");
  await vi.waitFor(() => expect(liveTabs()).toEqual(["component://Card.jsx"]));
  expect(document.activeElement?.closest(".cm-editor")).not.toBeNull();
  // a file without a component, and a project that isn't trusted, leave it as it is
  await open("main.go");
  await vi.waitFor(() => expect(el.querySelector(".cm-content")?.textContent).toContain("package main"));
  files.previewTrusted.mockReset().mockResolvedValue(false);
  await open("Button.tsx");
  await vi.waitFor(() => expect(files.previewTrusted).toHaveBeenCalledWith("Button.tsx"));
  expect(document.querySelector(".picker")).toBeNull();
  expect(liveTabs()).toEqual(["component://Card.jsx"]);
  // no second name line above the code, also after the focus moved between the panes
  expect(
    el.querySelector<HTMLElement>(".cm-editor")!.parentElement!.querySelector<HTMLElement>(":scope > .pane-name")!.offsetParent,
  ).toBeNull();
  // the eye opens the preview of the file in front, in the same pane
  files.previewTrusted.mockResolvedValue(true);
  el.querySelector(".render-toggle.live-toggle")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(liveTabs()).toEqual(["component://Button.tsx"]));
  expect(el.querySelectorAll(".component-preview")).toHaveLength(1);

  // a restart must not run the project's config by itself: the session keeps the file, not the preview
  root.unmount();
  const saved = Object.values(localStorage).join();
  expect(saved).toContain("Button.tsx");
  expect(saved).not.toContain("component://");
  // the preview's pane is left out of the session, not restored as a second copy of the code
  const session = Object.values(localStorage).find((v) => v.includes('"layout"'))!;
  expect(JSON.parse(session).layout).toHaveProperty("pane");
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

  // the preview has its own tab bar under the code; its tab's path is component://Button.tsx
  const previewTab = el.querySelector<HTMLElement>(".tabbar.pane-bar .tab");
  expect(previewTab).not.toBeNull();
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
  await vi.waitFor(() => expect(view.status()).toBe(""));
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

test("props are applied with Enter, invalid text reloads nothing, and the value survives closing the tab", async () => {
  const el = host();
  const startPreview = async () => "http://127.0.0.1:9/__ayaz_preview?file=UserCard.tsx";
  const ctx = { url: "/fs/w/component%3A//UserCard.tsx", onStatus: () => {}, startPreview };
  const mount = async () => {
    const view = mountComponent(el, ctx);
    cleanup.push(() => view.dispose());
    await vi.waitFor(() => expect(view.status()).toBe(""));
    return view;
  };
  const view = await mount();
  const frame = () => el.querySelector<HTMLIFrameElement>("iframe")!;
  const field = () => el.querySelector<HTMLInputElement>("input")!;
  const submit = (text: string) => {
    field().value = text;
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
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
  expect(field().offsetParent).not.toBeNull();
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
  const field = el.querySelector<HTMLInputElement>("input")!;
  field.value = '{"n": 1}';
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  ready("http://127.0.0.1:9/__ayaz_preview?file=Early.tsx");
  await vi.waitFor(() => expect(view.status()).toBe(""));
  expect(new URL(el.querySelector<HTMLIFrameElement>("iframe")!.src).searchParams.get("props")).toBe('{"n":1}');
});

test("the panes around a preview: files go to the code, other tabs survive, a closed code pane is not used", async () => {
  const el = host();
  const ed = new Editors(files as unknown as Files, "/ws", "", () => {});
  const tabHost = el.appendChild(document.createElement("div"));
  ed.setTabHost(tabHost);
  const pane = (id: number, from?: number) => ed.attach(id, el.appendChild(document.createElement("div")), from);
  pane(1);
  cleanup.push(() => [1, 2, 3].forEach((id) => ed.detach(id, true)));
  await ed.open("a.tsx", 1);
  pane(2, 1);
  ed.swapLive(2, "a.tsx", true);
  expect(ed.tabPaths(2)).toEqual(["component://a.tsx"]);

  // a pane the caller names gets the file, one that is only focused (the preview) does not
  ed.focus(2);
  await ed.open("b.tsx");
  expect(ed.currentTab(1)).toBe("b.tsx");
  expect(ed.currentTab(2)).toBe("component://a.tsx");
  pane(3, 2);
  await ed.open("c.tsx", 3);
  expect(ed.currentTab(3)).toBe("c.tsx");

  // the pane used last is closed: the next file still goes to code, not over the preview
  ed.focus(3);
  ed.detach(3, true);
  ed.focus(2);
  await ed.open("d.tsx");
  expect(ed.currentTab(1)).toBe("d.tsx");
  expect(ed.currentTab(2)).toBe("component://a.tsx");

  // only the preview's tab is replaced
  await ed.open("e.tsx", 2);
  await ed.open("component://a.tsx", 2);
  ed.swapLive(2, "f.tsx");
  expect(ed.tabPaths(2)).toEqual(["e.tsx", "component://f.tsx"]);
});

test("missing props open the field with a skeleton, without taking the focus", async () => {
  const el = host();
  const view = mountComponent(el, { url: "/x", onStatus: () => {}, startPreview: async () => "about:blank" });
  cleanup.push(() => view.dispose());
  await vi.waitFor(() => expect(view.status()).toBe(""));
  const source = el.querySelector<HTMLIFrameElement>("iframe")!.contentWindow;
  window.dispatchEvent(new MessageEvent("message", { data: { ayazPreviewNeeds: { user: {} } }, source }));
  expect(el.querySelector<HTMLInputElement>("input")!.value).toBe('{"user":{}}');
  expect(el.textContent).toContain("Needs props: user");
  expect(view.props!()).toBe(true);
  expect(document.activeElement).not.toBe(el.querySelector("input"));
  // closed by the user it stays closed; once the component shows, the note goes
  view.props!(true);
  window.dispatchEvent(new MessageEvent("message", { data: { ayazPreviewNeeds: { user: {} } }, source }));
  expect(view.props!()).toBe(false);
  window.dispatchEvent(new MessageEvent("message", { data: { ayazPreviewNeeds: null }, source }));
  expect(el.querySelector<HTMLElement>(".component-preview-needs")!.hidden).toBe(true);
});

import { BROWSER, COMPONENT, PREVIEW, fsUrl, viewerFor, type ViewHandle } from "../core/viewers";
import { diagramKind } from "../core/diagram";
import { browsable } from "../editor/mdlive";
import { backend } from "../core/backend";
import type { Buffers } from "../core/buffers";
import type { Bytes } from "../core/upload";

// What pressing the rendered/source toggle does in a tab: back to the source, to the viewer, or the Markdown reading view.
export type RenderToggle = { to: "source"; path: string } | { to: "viewer"; path: string } | { to: "reading" };

// `hasViewer`: the pane shows a mounted viewer now. False for paths that have no rendered form besides reading.
export function toggleTarget(path: string, hasViewer: boolean): RenderToggle {
  if (path.startsWith(PREVIEW)) {
    return { to: "source", path: path.slice(PREVIEW.length) };
  }
  if (!path.includes("://") && !path.startsWith("/") && /\.html?$/i.test(path)) {
    // same check as :browse, so INDEX.HTML toggles too
    return hasViewer ? { to: "source", path } : { to: "viewer", path: PREVIEW + path };
  }
  if (!/\.(svg|ipynb)$/.test(path) && !diagramKind(path)) {
    return { to: "reading" };
  }
  return hasViewer ? { to: "source", path } : { to: "viewer", path };
}

// A browser tab follows its address: the tab list names the new address in place of the old one. When the destination
// already has its own tab, this one joins it and the address is listed once.
export function followAddress(list: string[] | undefined, from: string, to: string) {
  const at = list?.indexOf(from) ?? -1;
  if (!list || at < 0) {
    return;
  }
  if (list.indexOf(to) >= 0) {
    list.splice(at, 1);
  } else {
    list[at] = to;
  }
}

export interface MountHooks {
  wsId: string;
  buffers: Buffers;
  // path → a viewer's zoom, pan or page, so a tab switch returns to it
  states: Map<string, unknown>;
  onStatus: () => void;
  onNavigate: (address: string) => void;
  startPreview: (path: string) => Promise<string>;
  onHeight?: (px: number) => void;
  saveNew: (dir: string, name: string, data: Bytes) => Promise<string>;
  readText?: (path: string) => Promise<{ content: string; mtime: number }>;
  writeText?: (path: string, content: string, expectedMtime: number) => Promise<number>;
}

// Mounts the viewer for path (PDF, image, HTML, browser, diagram, notebook) into body.
export function mountViewer(body: HTMLElement, path: string, hooks: MountHooks): ViewHandle {
  const cleanPath = path.startsWith(PREVIEW) ? path.slice(PREVIEW.length) : path;
  return viewerFor(path)!.mount(body, {
    url: path.startsWith(BROWSER) ? path.slice(BROWSER.length) : fsUrl(hooks.wsId, cleanPath),
    path: cleanPath,
    wsId: hooks.wsId,
    onStatus: hooks.onStatus,
    onNavigate: hooks.onNavigate,
    openURL: (u) => browsable(u) && void backend.openURL(u),
    startPreview: () => hooks.startPreview(path.slice(COMPONENT.length)),
    onHeight: hooks.onHeight,
    getContent: () => hooks.buffers.get(cleanPath)?.state.doc.toString() ?? null,
    readText: hooks.readText ? () => hooks.readText!(cleanPath) : undefined,
    writeText: hooks.writeText ? (content, expectedMtime) => hooks.writeText!(cleanPath, content, expectedMtime) : undefined,
    stream: (name) => backend.stream(name),
    saveNew: (name, data) => hooks.saveNew(cleanPath.slice(0, cleanPath.lastIndexOf("/") + 1), name, data),
    state: hooks.states.get(path),
    remember: (s) => hooks.states.set(path, s),
  });
}

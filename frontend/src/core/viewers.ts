// Pane content other than the editor and terminal (ADR-0011): a provider mounts into a pane's element.
// shortcut: the editor and terminal aren't providers yet, Editors handles them directly; move them here if a third kind of text view comes.
import { extOf } from "../lang/ext";
import type { Bytes } from "./upload";

export interface ViewHandle {
  focus(): void;
  dispose(): void;
  status(): string; // shown in the status line, e.g. "125% 640×480"
  reload?(): void; // the file changed on disk
  background?(color?: string): string; // the color behind the content, "" for none; a color sets it
  props?(toggle?: boolean): boolean; // shows or hides the props field, says whether it is open
  isDirty?(): boolean; // true if the viewer holds unsaved edits in memory
}

export interface ViewContext {
  url: string; // the file under /fs/
  path?: string; // workspace-relative file path
  wsId?: string; // workspace ID
  onStatus(): void; // status() changed
  onHeight?(px: number): void; // what the content would like to have
  onNavigate?(address: string): void; // the browser's page changed: the tab path follows it
  openURL?(url: string): void; // links inside the file, in the system browser
  // starts the Live Preview server, resolves to the page showing this file
  startPreview?(): Promise<string>;
  getContent?(): string | null; // live text from open buffer (e.g. for live SVG / HTML)
  readText?(): Promise<{ content: string; mtime: number }>; // read file text + mtime
  writeText?(content: string, expectedMtime: number): Promise<number>; // save text back to disk
  stream?(name: string): WebSocket; // open a backend stream (e.g. notebook kernel)
  // Writes bytes (a string is base64) as a new file next to this one, named name or name-2 and so on; resolves to its path.
  saveNew?(name: string, data: Bytes): Promise<string>;
  // What this viewer kept for the file last time (zoom, pan, PDF page); remember() hands the next mount its start.
  state?: unknown;
  remember?(state: unknown): void;
}

export interface ViewProvider {
  id: string;
  exts: string[];
  scheme?: string; // tab paths starting with it, "browser://" for the browser; the url is what follows
  mount(el: HTMLElement, ctx: ViewContext): ViewHandle;
}

const providers: ViewProvider[] = [];
export const registerViewer = (p: ViewProvider) => void providers.push(p);
export const BROWSER = "browser://"; // a browser tab's path: browser://localhost:3000
export const PREVIEW = "preview://"; // an HTML or live preview tab's path: preview://index.html
// a Live Preview tab's path: component://src/Button.tsx
export const COMPONENT = "component://";
// a file of this workspace
export const isComponentFile = (path: string) => /\.(tsx|jsx|vue)$/.test(path) && !path.includes("://") && !path.startsWith("/");
// Whether there is something to preview: a default export, or an export named like a component (not SAVE_LIMIT).
const COMPONENT_EXPORT =
  /^export\s+(default\b|(async\s+)?(function|class)\s+[A-Z]|const\s+[A-Z]\w*[a-z]|\{[^}]*\b[A-Z]\w*[a-z]\w*\b)/m;
export const hasComponent = (path: string, text: string) =>
  isComponentFile(path) && (path.endsWith(".vue") || COMPONENT_EXPORT.test(text));
// The address the next `:browse` opens: the last page a browser tab showed, port changes included.
export let lastBrowse = "localhost:3000";
export const rememberBrowse = (address: string) => (lastBrowse = address);
// The workspace path behind a preview tab: "preview://site/index.html" → "site/index.html", anything else unchanged.
export const previewPath = (path: string) => (path.startsWith(PREVIEW) ? path.slice(PREVIEW.length) : path);
export const viewerFor = (path: string) =>
  providers.find((p) => (p.scheme ? path.startsWith(p.scheme) : p.exts.includes(extOf(path))));

// /fs/<ws>/<path>, each segment encoded.
export const fsUrl = (ws: string, path: string) =>
  `/fs/${encodeURIComponent(ws)}/${path.split("/").map(encodeURIComponent).join("/")}`;

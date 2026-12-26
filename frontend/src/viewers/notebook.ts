// Interactive Jupyter notebook editor/viewer: CodeMirror 6 cells, live Python kernel execution,
// rich outputs with ANSI colors, markdown rendering, outline, variable inspector, and nbformat v4 saving.
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import MarkdownIt from "markdown-it";
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { markdown } from "@codemirror/lang-markdown";
import { bracketMatching, indentOnInput, type LanguageSupport } from "@codemirror/language";
import { linter, type Diagnostic } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, lineNumbers } from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import { ghost, ghostSource, type GhostProvider } from "../editor/ghost";
import { isVim } from "../core/settings";
import { registerViewer, type ViewContext, type ViewHandle } from "../core/viewers";
import { cmTheme } from "../theme/cm-theme";
import {
  ansiToHtml,
  appendStreamOutput,
  extractOutline,
  formatDuration,
  fromLines,
  newCell,
  notebookLanguage,
  parseNotebook,
  serializeNotebook,
  type CellType,
  type NotebookCell,
  type NotebookDoc,
  type NotebookOutput,
} from "./notebookModel";
import "./notebook.css";

interface KernelInfo {
  id: string;
  label: string;
  path: string;
}

interface KernelVar {
  name: string;
  type: string;
  repr: string;
}

interface KernelHover {
  symbol: string;
  type: string;
  signature?: string;
  summary?: string;
  doc?: string;
}

interface KernelDiag {
  line: number;
  col: number;
  end_line: number;
  end_col: number;
  severity: "error" | "warning" | "info";
  message: string;
}

interface CellRuntime {
  running: boolean;
  queued: boolean;
  durationMs?: number;
  error?: boolean;
  collapsed?: boolean;
  lastHeight?: number;
}

const md = new MarkdownIt({ html: true, linkify: true });
// Untrusted notebook HTML: strip scripts, handlers, styles, form elements, and external tracking images.
const cleanHtml = (html: string) => {
  const safe = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "script", "svg", "math"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "style", "srcset"],
  });
  const tpl = document.createElement("template");
  tpl.innerHTML = safe;
  for (const el of tpl.content.querySelectorAll("img[src], source[src]")) {
    const src = el.getAttribute("src") ?? "";
    if (/^(?:https?:)?\/\//i.test(src)) {
      el.removeAttribute("src");
      if (el.tagName === "IMG") {
        el.setAttribute("alt", el.getAttribute("alt") || "external image blocked");
      }
    }
  }
  return tpl.innerHTML;
};

const cleanAnsi = (html: string) => DOMPurify.sanitize(html, { ALLOWED_TAGS: ["span"], ALLOWED_ATTR: ["style"] });

// Renders Markdown with KaTeX math ($inline$ and $$display$$), skipping fenced/inline code spans.
function renderMarkdownWithMath(source: string): string {
  const nonce = Math.random().toString(36).slice(2, 10);
  const mathTokens: { key: string; html: string }[] = [];
  const stash = (expr: string, displayMode: boolean) => {
    const key = `AYAZMATH${nonce}_${mathTokens.length}_END`;
    mathTokens.push({
      key,
      html: katex.renderToString(expr.trim(), { displayMode, throwOnError: false, output: "html" }),
    });
    return key;
  };
  const codeTokens: { key: string; raw: string }[] = [];
  const codeRe = new RegExp(`AYAZCODE${nonce}_(\\d+)_END`, "g");
  const masked = source
    .replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
      const key = `AYAZCODE${nonce}_${codeTokens.length}_END`;
      codeTokens.push({ key, raw: m });
      return key;
    })
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => stash(expr, true))
    .replace(
      /(^|[^\\$])\$([^\s$][^$\n]*?[^\s$]|[^\s$])\$(?!\d)/g,
      (_, pre: string, expr: string) => `${pre}${stash(expr, false)}`,
    )
    .replace(codeRe, (m, i: string) => codeTokens[Number(i)]?.raw ?? m);

  let html = cleanHtml(md.render(masked));
  for (const tok of mathTokens) {
    html = html.replace(tok.key, () => tok.html);
  }
  return html;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, content = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = content;
  return node;
}

const ICONS = {
  play: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M6 4l15 8-15 8V4z"/></svg>',
  stop: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  restart:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  clear:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  up: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>',
  down: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  copy: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  trash:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  outline:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  vars: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>',
  save: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>',
  eyeOff:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94"/><path d="M1 1l22 22"/></svg>',
  format:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h10M4 17h13"/></svg>',
} as const;

function makeButton(
  cls: string,
  label: string,
  title: string,
  onClick: () => void,
  icon?: keyof typeof ICONS,
): HTMLButtonElement {
  const btn = el("button", cls);
  btn.type = "button";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  if (icon) {
    const ic = el("span", "nb-icon");
    ic.innerHTML = ICONS[icon];
    btn.append(ic);
  }
  if (label) {
    btn.append(el("span", "nb-btn-label", label));
  }
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function renderImage(src: string) {
  const wrap = el("div", "nb-image-wrap");
  const img = el("img", "nb-image");
  img.src = src;
  img.alt = "cell output";
  const toggle = el("button", "nb-image-toggle", "Original");
  toggle.type = "button";
  toggle.title = "Toggle dark-mode chart adaptation";
  toggle.setAttribute("aria-label", "Toggle dark-mode chart adaptation");
  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const raw = img.classList.toggle("nb-image-raw");
    toggle.textContent = raw ? "Adapt" : "Original";
  });
  wrap.append(img, toggle);
  return wrap;
}

function renderOutput(o: NotebookOutput): HTMLElement | null {
  if (o.output_type === "stream") {
    const pre = el("pre", `nb-output${o.name === "stderr" ? " nb-error" : ""}`);
    pre.innerHTML = cleanAnsi(ansiToHtml(fromLines(o.text)));
    return pre;
  }
  if (o.output_type === "error") {
    const pre = el("pre", "nb-output nb-error");
    const raw = (o.traceback ?? []).join("\n") || `${o.ename ?? "Error"}: ${o.evalue ?? ""}`;
    pre.innerHTML = cleanAnsi(ansiToHtml(raw));
    return pre;
  }
  const data: Record<string, unknown> = o.data ?? {};
  for (const type of ["image/png", "image/jpeg"]) {
    if (data[type]) {
      return renderImage(`data:${type};base64,${fromLines(data[type]).replace(/\s/g, "")}`);
    }
  }
  if (data["image/svg+xml"]) {
    return renderImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(fromLines(data["image/svg+xml"]))}`);
  }
  if (data["text/markdown"]) {
    const box = el("div", "nb-output nb-html");
    box.innerHTML = renderMarkdownWithMath(fromLines(data["text/markdown"]));
    return box;
  }
  if (data["text/html"]) {
    const box = el("div", "nb-output nb-html");
    box.innerHTML = cleanHtml(fromLines(data["text/html"]));
    return box;
  }
  if (data["application/json"]) {
    try {
      return el("pre", "nb-output nb-json", JSON.stringify(data["application/json"], null, 2));
    } catch {
      return el("pre", "nb-output nb-json", String(data["application/json"]));
    }
  }
  if (data["text/plain"]) {
    const pre = el("pre", "nb-output");
    pre.innerHTML = cleanAnsi(ansiToHtml(fromLines(data["text/plain"])));
    return pre;
  }
  return null;
}

// Static DOM rendering (used by existing callers/tests and as a quick preview).
export function renderNotebook(source: string): HTMLElement | null {
  const doc = parseNotebook(source);
  if (!doc) {
    return null;
  }
  const page = el("div", "nb-page");
  for (const c of doc.cells) {
    if (c.cell_type === "markdown") {
      const box = el("div", "nb-markdown");
      box.innerHTML = renderMarkdownWithMath(c.source);
      page.append(box);
    } else {
      const cell = el("div", "nb-cell");
      cell.append(el("div", "nb-count", c.cell_type === "code" ? `[${c.execution_count ?? " "}]` : ""));
      cell.append(el("pre", "nb-source", c.source));
      for (const o of c.outputs) {
        const shown = o && renderOutput(o);
        if (shown) {
          cell.append(shown);
        }
      }
      page.append(cell);
    }
  }
  return page;
}

function codeLanguage(lang: string): LanguageSupport | null {
  if (lang === "python" || lang === "py" || lang === "python3" || !lang) {
    return python();
  }
  if (lang === "markdown" || lang === "md") {
    return markdown();
  }
  return null;
}

export function mountNotebook(host: HTMLElement, ctx: ViewContext): ViewHandle {
  const root = el("div", "notebook-viewer");
  root.tabIndex = 0;
  host.append(root);

  // Follow Ayaz's light/dark theme color-scheme so plots adapt cleanly in dark mode without modifying the file.
  const syncScheme = () => {
    const scheme = getComputedStyle(document.documentElement).colorScheme;
    root.dataset.nbScheme = scheme === "light" ? "light" : "dark";
  };
  syncScheme();
  const schemeObserver = new MutationObserver(syncScheme);
  schemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });

  let doc: NotebookDoc | null = null;
  let mtime = 0;
  let dirty = false;
  let changeGen = 0;
  let saving = false;
  type UndoEntry =
    | { kind: "delete"; index: number; cell: NotebookCell }
    | { kind: "clearAll"; saved: { id: string; outputs: NotebookOutput[]; execution_count: number | null }[] }
    | { kind: "convert"; id: string; cell_type: CellType; outputs: NotebookOutput[]; execution_count: number | null };
  const undoStack: UndoEntry[] = [];
  let clipboardCell: NotebookCell | null = null;
  const pushUndo = (entry: UndoEntry) => {
    undoStack.push(entry);
    if (undoStack.length > 20) {
      undoStack.shift();
    }
  };
  let selectedIdx = 0;
  let editingIdx: number | null = null;
  let showOutline = false;
  let showVars = false;
  const OUTLINE_AUTO_KEY = "ayaz.nb.outlineAuto";
  const getOutlineAuto = () => {
    try {
      return localStorage.getItem(OUTLINE_AUTO_KEY) !== "off";
    } catch {
      return true;
    }
  };
  const setOutlineAuto = (on: boolean) => {
    try {
      localStorage.setItem(OUTLINE_AUTO_KEY, on ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
  };
  let statusText = "";
  let pendingD = false;
  let dTimer: ReturnType<typeof setTimeout> | null = null;
  let seq = 0;
  let disposed = false;

  // Kernel stream state
  let sock: WebSocket | null = null;
  let kernels: KernelInfo[] = [];
  let selectedKernel = "";
  let kernelState: "off" | "idle" | "busy" | "error" = "off";
  let kernelMessage = "";
  let vars: KernelVar[] = [];
  let runSeq = 0;
  const runQueue: { cellId: string; reqId: string }[] = [];
  const activeRuns = new Map<string, string>(); // reqId -> cellId
  const runtime = new Map<string, CellRuntime>();
  const completionWaiters = new Map<string, (items: string[]) => void>();
  const diagWaiters = new Map<string, (items: KernelDiag[]) => void>();
  const hoverWaiters = new Map<string, (h: KernelHover | null) => void>();
  const formatWaiters = new Map<string, (f: { formatted: string; formatter: string; message?: string }) => void>();
  const varsWaiters = new Map<string, (list: KernelVar[]) => void>();

  const flushWaiters = () => {
    for (const fn of completionWaiters.values()) {
      fn([]);
    }
    completionWaiters.clear();
    for (const fn of diagWaiters.values()) {
      fn([]);
    }
    diagWaiters.clear();
    for (const fn of hoverWaiters.values()) {
      fn(null);
    }
    hoverWaiters.clear();
    for (const fn of formatWaiters.values()) {
      fn({ formatted: "", formatter: "" });
    }
    formatWaiters.clear();
    varsWaiters.clear();
  };

  // Mounted CodeMirror editors for code cells & active markdown editor
  const editors = new Map<string, EditorView>();

  // Layout containers
  const toolbarHost = el("div", "nb-toolbar-host");
  const body = el("div", "nb-body");
  const main = el("div", "nb-main");
  const side = el("aside", "nb-side");
  side.hidden = true;
  const toast = el("div", "nb-toast");
  toast.hidden = true;
  body.append(main, side);
  root.append(toolbarHost, toast, body);

  // Lazy React mount for the shared IconButton/lucide toolbar (same pattern as viewers/market.ts).
  let toolbarRender: (() => void) | null = null;
  let toolbarUnmount = () => {};
  const renderToolbar = () => {
    toolbarRender?.();
  };
  void Promise.all([import("react"), import("react-dom/client"), import("./NotebookToolbar")]).then(([react, dom, mod]) => {
    if (disposed) {
      return;
    }
    const reactRoot = dom.createRoot(toolbarHost);
    toolbarUnmount = () => reactRoot.unmount();
    toolbarRender = () => {
      reactRoot.render(
        react.createElement(mod.NotebookToolbar, {
          kernels,
          selectedKernel,
          kernelState,
          showOutline,
          showVars,
          dirty,
          saving,
          onAddCode: () => insertCell(toolbarInsertIndex(), "code", true),
          onAddMarkdown: () => insertCell(toolbarInsertIndex(), "markdown", true),
          onRunAll: runAll,
          onInterrupt: () => sendKernel({ cmd: "interrupt" }),
          onRestart: () => sendKernel({ cmd: "restart" }),
          onClearAll: clearAllOutputs,
          onToggleOutline: () => {
            showOutline = !showOutline;
            setOutlineAuto(showOutline);
            if (showOutline) {
              showVars = false;
            }
            renderToolbar();
            renderSide();
          },
          onToggleVars: () => {
            showVars = !showVars;
            if (showVars) {
              showOutline = false;
              requestVars();
            }
            renderToolbar();
            renderSide();
          },
          onSave: () => void saveNotebook(),
          onSelectKernel: (id: string) => {
            selectedKernel = id;
            sendKernel({ cmd: "select", python: selectedKernel });
            renderToolbar();
            updateStatus();
          },
        }),
      );
    };
    renderToolbar();
  });

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const notify = (msg: string, isError = false) => {
    toast.textContent = msg;
    toast.classList.toggle("nb-toast-error", isError);
    toast.hidden = false;
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 3000);
  };

  const updateStatus = () => {
    if (!doc) {
      statusText = "not a notebook";
      ctx.onStatus();
      return;
    }
    const parts = [`${doc.cells.length} ${doc.cells.length === 1 ? "cell" : "cells"}`];
    const k = kernels.find((x) => x.id === selectedKernel);
    if (k) {
      parts.push(k.label);
    }
    if (kernelState === "busy") {
      parts.push("running…");
    }
    if (dirty) {
      parts.push("modified");
    }
    statusText = parts.join(" · ");
    ctx.onStatus();
  };

  const markDirty = () => {
    changeGen++;
    if (!dirty) {
      dirty = true;
      renderToolbar();
      updateStatus();
    }
  };

  const saveNotebook = async () => {
    if (!doc || saving) {
      return;
    }
    if (!ctx.writeText) {
      notify("Save unavailable in read-only mode", true);
      return;
    }
    saving = true;
    const savedGen = changeGen;
    renderToolbar();
    try {
      const text = serializeNotebook(doc);
      mtime = await ctx.writeText(text, mtime);
      if (changeGen === savedGen) {
        dirty = false;
      }
      notify(dirty ? "Saved (newer edits pending)" : "Saved notebook");
    } catch (err) {
      notify(`Save failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      saving = false;
      renderToolbar();
      updateStatus();
    }
  };

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const sendKernel = (payload: Record<string, unknown>) => {
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(enc.encode(JSON.stringify(payload)));
      return true;
    }
    return false;
  };

  const requestCompletions = (code: string, cursor: number): Promise<string[]> => {
    if (!sock || sock.readyState !== WebSocket.OPEN || kernelState === "busy") {
      return Promise.resolve([]);
    }
    const id = `cmp-${++runSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        completionWaiters.delete(id);
        resolve([]);
      }, 600);
      completionWaiters.set(id, (items) => {
        clearTimeout(timer);
        resolve(items);
      });
      sendKernel({ cmd: "complete", id, code, cursor });
    });
  };

  const requestDiagnostics = (code: string): Promise<KernelDiag[]> => {
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      return Promise.resolve([]);
    }
    const id = `chk-${++runSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        diagWaiters.delete(id);
        resolve([]);
      }, 800);
      diagWaiters.set(id, (items) => {
        clearTimeout(timer);
        resolve(items);
      });
      sendKernel({ cmd: "check", id, code });
    });
  };

  const requestHover = (code: string, cursor: number): Promise<KernelHover | null> => {
    if (!sock || sock.readyState !== WebSocket.OPEN || kernelState === "busy") {
      return Promise.resolve(null);
    }
    const id = `hov-${++runSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        hoverWaiters.delete(id);
        resolve(null);
      }, 800);
      hoverWaiters.set(id, (h) => {
        clearTimeout(timer);
        resolve(h);
      });
      sendKernel({ cmd: "hover", id, code, cursor });
    });
  };

  const requestFormat = (code: string): Promise<{ formatted: string; formatter: string; message?: string } | null> => {
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      return Promise.resolve(null);
    }
    const id = `fmt-${++runSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        formatWaiters.delete(id);
        resolve(null);
      }, 4000);
      formatWaiters.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      sendKernel({ cmd: "format", id, code });
    });
  };

  const formatCell = async (cell: NotebookCell) => {
    if (cell.cell_type !== "code") {
      return;
    }
    const res = await requestFormat(cell.source);
    if (!res) {
      notify("Formatter unavailable (run a cell or select a kernel)", true);
      return;
    }
    if (!res.formatter) {
      notify(res.message || "Could not format cell", true);
      return;
    }
    const ed = editors.get(cell.id);
    if (ed && res.formatted !== cell.source) {
      ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: res.formatted } });
      notify(`Formatted (${res.formatter})`);
    } else {
      notify(`Already formatted (${res.formatter})`);
    }
  };

  const gotoDefinition = (symbol: string) => {
    if (!doc || !symbol) {
      return false;
    }
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [new RegExp(`^\\s*(?:def|class)\\s+${escaped}\\b`, "m"), new RegExp(`^\\s*${escaped}\\s*[:=](?!=)`, "m")];
    for (const pat of patterns) {
      for (let i = 0; i < doc.cells.length; i++) {
        const c = doc.cells[i];
        if (c.cell_type !== "code") {
          continue;
        }
        const m = pat.exec(c.source);
        if (m) {
          selectedIdx = i;
          editingIdx = i;
          renderAllCells();
          const ed = editors.get(c.id);
          if (ed) {
            const pos = Math.min(m.index, ed.state.doc.length);
            ed.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
            ed.focus();
          }
          return true;
        }
      }
    }
    notify(`No definition for "${symbol}" in this notebook`);
    return false;
  };

  const requestVars = () => {
    if (!sock || sock.readyState !== WebSocket.OPEN || kernelState === "busy") {
      return;
    }
    const id = `vars-${++runSeq}`;
    varsWaiters.set(id, (list) => {
      vars = list;
      if (showVars) {
        renderSide();
      }
    });
    sendKernel({ cmd: "vars", id });
  };

  const connectKernel = () => {
    if (!ctx.stream || !ctx.wsId || sock) {
      return;
    }
    try {
      sock = ctx.stream("notebook");
    } catch {
      kernelState = "error";
      kernelMessage = "Could not open kernel stream";
      renderToolbar();
      return;
    }
    sock.onopen = () => {
      sendKernel({ ws: ctx.wsId, path: ctx.path ?? "", python: selectedKernel });
    };
    sock.onmessage = (ev) => {
      let text = "";
      if (typeof ev.data === "string") {
        text = ev.data;
      } else if (ev.data instanceof ArrayBuffer) {
        text = dec.decode(ev.data);
      } else if (ArrayBuffer.isView(ev.data)) {
        text = dec.decode(ev.data);
      } else {
        return;
      }
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      handleKernelFrame(msg);
    };
    sock.onclose = () => {
      sock = null;
      kernelState = "off";
      activeRuns.clear();
      runQueue.length = 0;
      for (const rt of runtime.values()) {
        rt.running = false;
        rt.queued = false;
      }
      if (!disposed) {
        renderToolbar();
        updateStatus();
      }
    };
  };

  const findCell = (id: string) => doc?.cells.find((c) => c.id === id) ?? null;

  const pumpQueue = () => {
    if (activeRuns.size > 0 || runQueue.length === 0) {
      return;
    }
    const next = runQueue.shift()!;
    const cell = findCell(next.cellId);
    if (!cell || cell.cell_type !== "code") {
      pumpQueue();
      return;
    }
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      connectKernel();
      runQueue.unshift(next);
      setTimeout(() => {
        if (!disposed && sock && sock.readyState === WebSocket.OPEN) {
          pumpQueue();
        }
      }, 250);
      return;
    }
    const rt = runtime.get(cell.id) ?? { running: false, queued: false };
    const outBox = main.querySelector<HTMLElement>(`[data-outputs-id="${CSS.escape(cell.id)}"]`);
    if (outBox && !outBox.hidden && outBox.offsetHeight > 0) {
      rt.lastHeight = outBox.offsetHeight;
    }
    rt.queued = false;
    rt.running = true;
    rt.error = false;
    runtime.set(cell.id, rt);
    activeRuns.set(next.reqId, cell.id);
    kernelState = "busy";
    cell.outputs = [];
    updateCellOutputDOM(cell);
    renderCellGutter(cell);
    renderToolbar();
    updateStatus();
    sendKernel({ cmd: "exec", id: next.reqId, code: cell.source });
  };

  const handleKernelFrame = (msg: Record<string, any>) => {
    const type = msg.type;
    if (type === "ready") {
      const hadActive = activeRuns.size > 0;
      if (hadActive) {
        activeRuns.clear();
        flushWaiters();
        for (const rt of runtime.values()) {
          rt.running = false;
        }
        vars = [];
      }
      kernels = Array.isArray(msg.kernels) ? msg.kernels : [];
      selectedKernel = typeof msg.selected === "string" ? msg.selected : "";
      kernelState = kernels.length > 0 ? "idle" : "error";
      kernelMessage = kernels.length > 0 ? "" : "No Python interpreter found";
      renderToolbar();
      if (hadActive) {
        renderSide();
        renderAllCells();
      }
      updateStatus();
      if (runQueue.length > 0 && activeRuns.size === 0) {
        pumpQueue();
      }
      return;
    }
    if (type === "restarted" || type === "worker_exited") {
      activeRuns.clear();
      runQueue.length = 0;
      flushWaiters();
      for (const rt of runtime.values()) {
        rt.running = false;
        rt.queued = false;
      }
      vars = [];
      kernelState = type === "worker_exited" && msg.status === "error" ? "error" : "idle";
      notify(
        type === "worker_exited" ? "Kernel exited — next Run starts a fresh kernel" : "Kernel restarted",
        type === "worker_exited",
      );
      renderToolbar();
      renderSide();
      renderAllCells();
      updateStatus();
      return;
    }
    if (type === "vars") {
      const list = Array.isArray(msg.vars) ? (msg.vars as KernelVar[]) : [];
      const fn = typeof msg.id === "string" ? varsWaiters.get(msg.id) : undefined;
      if (fn) {
        varsWaiters.delete(msg.id);
        fn(list);
      }
      return;
    }
    if (type === "completions") {
      const fn = completionWaiters.get(msg.id);
      if (fn) {
        completionWaiters.delete(msg.id);
        fn(Array.isArray(msg.items) ? msg.items : []);
      }
      return;
    }
    if (type === "diagnostics") {
      const fn = diagWaiters.get(msg.id);
      if (fn) {
        diagWaiters.delete(msg.id);
        fn(Array.isArray(msg.diagnostics) ? msg.diagnostics : []);
      }
      return;
    }
    if (type === "hover") {
      const fn = hoverWaiters.get(msg.id);
      if (fn) {
        hoverWaiters.delete(msg.id);
        fn(msg.hover ?? null);
      }
      return;
    }
    if (type === "formatted") {
      const fn = formatWaiters.get(msg.id);
      if (fn) {
        formatWaiters.delete(msg.id);
        fn({
          formatted: typeof msg.formatted === "string" ? msg.formatted : "",
          formatter: typeof msg.formatter === "string" ? msg.formatter : "",
          message: typeof msg.message === "string" ? msg.message : undefined,
        });
      }
      return;
    }
    if (type === "kernel_error") {
      kernelMessage = String(msg.message ?? "Kernel error");
      notify(kernelMessage, true);
      if (activeRuns.size === 0) {
        kernelState = "error";
        renderToolbar();
        updateStatus();
      }
      return;
    }

    const reqId = typeof msg.id === "string" ? msg.id : "";
    const cellId = activeRuns.get(reqId);
    const cell = cellId ? findCell(cellId) : null;
    if (!cell) {
      if (type === "done") {
        activeRuns.delete(reqId);
        kernelState = activeRuns.size > 0 ? "busy" : "idle";
        renderToolbar();
        pumpQueue();
      }
      return;
    }

    if (type === "started") {
      cell.execution_count = typeof msg.execution_count === "number" ? msg.execution_count : cell.execution_count;
      renderCellGutter(cell);
    } else if (type === "stream") {
      const name = msg.name === "stderr" ? "stderr" : "stdout";
      cell.outputs = appendStreamOutput(cell.outputs, name, String(msg.text ?? ""));
      updateCellOutputDOM(cell);
      markDirty();
    } else if (type === "output" && msg.output) {
      cell.outputs = [...cell.outputs, msg.output as NotebookOutput];
      updateCellOutputDOM(cell);
      markDirty();
    } else if (type === "error") {
      const rt = runtime.get(cell.id) ?? { running: false, queued: false };
      rt.error = true;
      runtime.set(cell.id, rt);
      cell.outputs = [
        ...cell.outputs,
        {
          output_type: "error",
          ename: String(msg.ename ?? "Error"),
          evalue: String(msg.evalue ?? ""),
          traceback: Array.isArray(msg.traceback) ? msg.traceback : [],
        },
      ];
      updateCellOutputDOM(cell);
      markDirty();
    } else if (type === "done") {
      activeRuns.delete(reqId);
      if (typeof msg.execution_count === "number") {
        cell.execution_count = msg.execution_count;
      }
      const rt = runtime.get(cell.id) ?? { running: false, queued: false };
      rt.running = false;
      rt.queued = false;
      rt.durationMs = typeof msg.duration_ms === "number" ? msg.duration_ms : undefined;
      rt.error = msg.status === "error";
      runtime.set(cell.id, rt);
      renderCellGutter(cell);
      updateCellOutputDOM(cell);
      if (msg.status === "error" && runQueue.length > 0) {
        for (const q of runQueue) {
          const qrt = runtime.get(q.cellId);
          if (qrt) {
            qrt.queued = false;
          }
          const qc = findCell(q.cellId);
          if (qc) {
            renderCellGutter(qc);
          }
        }
        runQueue.length = 0;
        notify("Stopped Run All after error", true);
      }
      kernelState = activeRuns.size > 0 ? "busy" : "idle";
      renderToolbar();
      updateStatus();
      if (showVars && activeRuns.size === 0) {
        requestVars();
      }
      pumpQueue();
    }
  };

  const runCellAt = (index: number, mode: "stay" | "advance" | "insertBelow" = "stay") => {
    if (!doc || index < 0 || index >= doc.cells.length) {
      return;
    }
    const cell = doc.cells[index];
    if (cell.cell_type === "markdown") {
      if (editingIdx === index) {
        editingIdx = null;
      }
    } else if (cell.cell_type === "code") {
      if (!ctx.stream || !ctx.wsId) {
        notify("Kernel unavailable in this context", true);
        return;
      }
      if (!sock) {
        connectKernel();
      }
      const reqId = `run-${++runSeq}`;
      const rt = runtime.get(cell.id) ?? { running: false, queued: false };
      rt.queued = true;
      runtime.set(cell.id, rt);
      runQueue.push({ cellId: cell.id, reqId });
      pumpQueue();
    }

    if (mode === "advance") {
      if (index === doc.cells.length - 1) {
        insertCell(index + 1, "code", true);
      } else {
        selectCell(index + 1, false);
        renderAllCells();
      }
    } else if (mode === "insertBelow") {
      insertCell(index + 1, "code", true);
    } else {
      renderAllCells();
    }
  };

  const runAll = () => {
    if (!doc) {
      return;
    }
    if (!ctx.stream || !ctx.wsId) {
      notify("Kernel unavailable in this context", true);
      return;
    }
    if (!sock) {
      connectKernel();
    }
    for (const cell of doc.cells) {
      if (cell.cell_type === "code") {
        const reqId = `run-${++runSeq}`;
        const rt = runtime.get(cell.id) ?? { running: false, queued: false };
        rt.queued = true;
        runtime.set(cell.id, rt);
        runQueue.push({ cellId: cell.id, reqId });
      }
    }
    renderAllCells();
    pumpQueue();
  };

  const clearAllOutputs = () => {
    if (!doc) {
      return;
    }
    const saved: { id: string; outputs: NotebookOutput[]; execution_count: number | null }[] = [];
    for (const c of doc.cells) {
      if (c.outputs.length > 0 || c.execution_count !== null) {
        saved.push({ id: c.id, outputs: [...c.outputs], execution_count: c.execution_count });
        c.outputs = [];
        c.execution_count = null;
        runtime.delete(c.id);
      }
    }
    if (saved.length > 0) {
      pushUndo({ kind: "clearAll", saved });
      markDirty();
      renderAllCells();
      notify("Cleared all outputs — press u to undo");
    }
  };

  // Inserts after the selected cell when it is on screen; otherwise after the last visible cell in view.
  const toolbarInsertIndex = (): number => {
    if (!doc || doc.cells.length === 0) {
      return 0;
    }
    const viewRect = main.getBoundingClientRect();
    const selEl = main.querySelector<HTMLElement>(`[data-cell-idx="${selectedIdx}"]`);
    if (selEl) {
      const r = selEl.getBoundingClientRect();
      if (r.bottom > viewRect.top && r.top < viewRect.bottom) {
        return selectedIdx + 1;
      }
    }
    let lastVisible = selectedIdx;
    const nodes = main.querySelectorAll<HTMLElement>("[data-cell-idx]");
    for (const node of nodes) {
      const r = node.getBoundingClientRect();
      if (r.top < viewRect.bottom && r.bottom > viewRect.top) {
        lastVisible = Number(node.dataset.cellIdx ?? lastVisible);
      }
    }
    return Math.min(doc.cells.length, lastVisible + 1);
  };

  const insertCell = (at: number, type: CellType, edit = true) => {
    if (!doc) {
      return;
    }
    const c = newCell(type);
    doc.cells.splice(at, 0, c);
    selectedIdx = at;
    editingIdx = edit ? at : null;
    markDirty();
    renderAllCells();
    if (edit) {
      editors.get(c.id)?.focus();
    }
    if (showOutline) {
      renderSide();
    }
    updateStatus();
  };

  const deleteCell = (at: number) => {
    if (!doc || doc.cells.length === 0) {
      return;
    }
    const [removed] = doc.cells.splice(at, 1);
    pushUndo({ kind: "delete", index: at, cell: removed });
    const ed = editors.get(removed.id);
    if (ed) {
      ed.destroy();
      editors.delete(removed.id);
    }
    runtime.delete(removed.id);
    selectedIdx = Math.max(0, Math.min(selectedIdx, doc.cells.length - 1));
    editingIdx = null;
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
    updateStatus();
    notify("Cell deleted — press u to undo");
  };

  const undoAction = () => {
    if (!doc || undoStack.length === 0) {
      return;
    }
    const entry = undoStack.pop()!;
    if (entry.kind === "delete") {
      const at = Math.min(entry.index, doc.cells.length);
      doc.cells.splice(at, 0, entry.cell);
      selectedIdx = at;
      editingIdx = null;
      notify("Restored deleted cell");
    } else if (entry.kind === "clearAll") {
      for (const s of entry.saved) {
        const c = doc.cells.find((x) => x.id === s.id);
        if (c) {
          c.outputs = s.outputs;
          c.execution_count = s.execution_count;
        }
      }
      notify("Restored cleared outputs");
    } else {
      const c = doc.cells.find((x) => x.id === entry.id);
      if (c) {
        const ed = editors.get(c.id);
        if (ed) {
          ed.destroy();
          editors.delete(c.id);
        }
        c.cell_type = entry.cell_type;
        c.outputs = entry.outputs;
        c.execution_count = entry.execution_count;
      }
      notify("Reverted cell type change");
    }
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
    updateStatus();
  };

  const copyCellAt = (at: number) => {
    if (!doc || at < 0 || at >= doc.cells.length) {
      return;
    }
    const orig = doc.cells[at];
    clipboardCell = {
      ...orig,
      metadata: { ...orig.metadata },
      outputs: [...orig.outputs],
      extra: { ...orig.extra },
    };
    notify("Copied cell");
  };

  const cutCellAt = (at: number) => {
    if (!doc || at < 0 || at >= doc.cells.length) {
      return;
    }
    copyCellAt(at);
    deleteCell(at);
    notify("Cut cell — press v to paste or u to undo");
  };

  const pasteCellAfter = (at: number) => {
    if (!doc || !clipboardCell) {
      return;
    }
    const copy = newCell(clipboardCell.cell_type, clipboardCell.source);
    copy.metadata = { ...clipboardCell.metadata };
    copy.outputs = [...clipboardCell.outputs];
    copy.execution_count = clipboardCell.execution_count;
    const target = Math.min(doc.cells.length, Math.max(0, at + 1));
    doc.cells.splice(target, 0, copy);
    selectedIdx = target;
    editingIdx = null;
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
    updateStatus();
    notify("Pasted cell");
  };

  const moveCell = (at: number, delta: -1 | 1) => {
    if (!doc) {
      return;
    }
    const to = at + delta;
    if (to < 0 || to >= doc.cells.length) {
      return;
    }
    const [item] = doc.cells.splice(at, 1);
    doc.cells.splice(to, 0, item);
    selectedIdx = to;
    if (editingIdx === at) {
      editingIdx = to;
    }
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
  };

  const duplicateCell = (at: number) => {
    if (!doc) {
      return;
    }
    const orig = doc.cells[at];
    const copy = newCell(orig.cell_type, orig.source);
    copy.metadata = { ...orig.metadata };
    doc.cells.splice(at + 1, 0, copy);
    selectedIdx = at + 1;
    editingIdx = null;
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
    updateStatus();
  };

  const convertCell = (at: number, type: CellType) => {
    if (!doc) {
      return;
    }
    const cell = doc.cells[at];
    if (cell.cell_type === type) {
      return;
    }
    pushUndo({
      kind: "convert",
      id: cell.id,
      cell_type: cell.cell_type,
      outputs: [...cell.outputs],
      execution_count: cell.execution_count,
    });
    const ed = editors.get(cell.id);
    if (ed) {
      ed.destroy();
      editors.delete(cell.id);
    }
    cell.cell_type = type;
    if (type !== "code") {
      cell.outputs = [];
      cell.execution_count = null;
    }
    markDirty();
    renderAllCells();
    if (showOutline) {
      renderSide();
    }
  };

  const updateSelectionDOM = () => {
    main.querySelectorAll(".nb-cell-selected").forEach((n) => n.classList.remove("nb-cell-selected"));
    const node = main.querySelector<HTMLElement>(`[data-cell-idx="${selectedIdx}"]`);
    node?.classList.add("nb-cell-selected");
    node?.scrollIntoView({ block: "nearest" });
    if (showOutline) {
      renderSide();
    }
  };

  const selectCell = (at: number, edit = false) => {
    if (!doc || doc.cells.length === 0) {
      return;
    }
    selectedIdx = Math.max(0, Math.min(at, doc.cells.length - 1));
    if (edit) {
      editingIdx = selectedIdx;
    }
    const node = main.querySelector<HTMLElement>(`[data-cell-idx="${selectedIdx}"]`);
    node?.scrollIntoView({ block: "nearest" });
  };

  const createCellEditor = (cell: NotebookCell, index: number): EditorView => {
    const lang =
      cell.cell_type === "markdown" ? markdown() : cell.cell_type === "code" ? codeLanguage(notebookLanguage(doc!)) : null;
    const isPy = cell.cell_type === "code" && notebookLanguage(doc!) === "python";
    const kernelComplete = async (context: CompletionContext) => {
      const word = context.matchBefore(/[A-Za-z0-9_.]+/);
      if (!word || (word.from === word.to && !context.explicit)) {
        return null;
      }
      const items = await requestCompletions(context.state.doc.toString(), context.pos);
      if (items.length === 0) {
        return null;
      }
      return {
        from: word.from,
        options: items.map((label) => ({ label, type: label.endsWith("(") ? "function" : "variable" })),
      };
    };

    const ghostProvider: GhostProvider = {
      async suggest(textDoc, pos, signal) {
        const line = textDoc.lineAt(pos);
        const before = line.text.slice(0, pos - line.from);
        const m = before.match(/[A-Za-z_][A-Za-z0-9_.]*$/);
        if (!m || m[0].length < 2) {
          return null;
        }
        const items = await requestCompletions(textDoc.toString(), pos);
        if (signal.aborted || items.length === 0) {
          return null;
        }
        const best = items.find((it) => it.startsWith(m[0]) && it.length > m[0].length);
        return best ? best.slice(m[0].length) : null;
      },
    };

    const pyLinter = linter(
      async (v) => {
        const code = v.state.doc.toString();
        if (!code.trim()) {
          return [];
        }
        const diags = await requestDiagnostics(code);
        const out: Diagnostic[] = [];
        for (const d of diags) {
          const lineNum = Math.min(Math.max(1, d.line), v.state.doc.lines);
          const lineObj = v.state.doc.line(lineNum);
          const from = Math.min(lineObj.from + Math.max(0, d.col - 1), lineObj.to);
          const endLineNum = Math.min(Math.max(lineNum, d.end_line), v.state.doc.lines);
          const endLineObj = v.state.doc.line(endLineNum);
          const to = Math.max(from + 1, Math.min(endLineObj.from + Math.max(0, d.end_col - 1), v.state.doc.length));
          out.push({ from, to: Math.min(to, v.state.doc.length), severity: d.severity, message: d.message });
        }
        return out;
      },
      { delay: 450 },
    );

    const pyHover = hoverTooltip(async (v, pos) => {
      const info = await requestHover(v.state.doc.toString(), pos);
      if (!info) {
        return null;
      }
      return {
        pos,
        above: true,
        create() {
          const dom = el("div", "nb-hover");
          const head = el("div", "nb-hover-head", info.signature || `${info.symbol}: ${info.type}`);
          dom.append(head);
          if (info.summary) {
            dom.append(el("div", "nb-hover-summary", info.summary));
          }
          if (info.doc) {
            dom.append(el("pre", "nb-hover-doc", info.doc));
          }
          return { dom };
        },
      };
    });

    const view = new EditorView({
      state: EditorState.create({
        doc: cell.source,
        extensions: [
          ...(isVim() ? [vim(), EditorState.allowMultipleSelections.of(true)] : []),
          cmTheme,
          ...(cell.cell_type === "code" ? [lineNumbers()] : []),
          history(),
          bracketMatching(),
          indentOnInput(),
          EditorView.lineWrapping,
          ...(lang ? [lang] : []),
          ...(isPy
            ? [autocompletion({ override: [kernelComplete] }), ghostSource.of(() => ghostProvider), ghost(), pyLinter, pyHover]
            : []),
          keymap.of([
            ...(isPy
              ? [
                  {
                    key: "Shift-Alt-f",
                    run: () => {
                      void formatCell(cell);
                      return true;
                    },
                  },
                  {
                    key: "F12",
                    run: (v: EditorView) => {
                      const pos = v.state.selection.main.head;
                      const line = v.state.doc.lineAt(pos);
                      const col = pos - line.from;
                      const left = line.text.slice(0, col).match(/[A-Za-z_][A-Za-z0-9_]*$/)?.[0] ?? "";
                      const right = line.text.slice(col).match(/^[A-Za-z0-9_]*/)?.[0] ?? "";
                      return gotoDefinition(left + right);
                    },
                  },
                ]
              : []),
            {
              key: "Shift-Enter",
              run: () => {
                const idx = doc?.cells.findIndex((c) => c.id === cell.id) ?? index;
                runCellAt(idx, "advance");
                return true;
              },
            },
            {
              key: "Mod-Enter",
              run: () => {
                const idx = doc?.cells.findIndex((c) => c.id === cell.id) ?? index;
                runCellAt(idx, "stay");
                return true;
              },
            },
            {
              key: "Alt-Enter",
              run: () => {
                const idx = doc?.cells.findIndex((c) => c.id === cell.id) ?? index;
                runCellAt(idx, "insertBelow");
                return true;
              },
            },
            {
              key: "Mod-s",
              run: () => {
                void saveNotebook();
                return true;
              },
            },
            {
              key: "Escape",
              run: () => {
                editingIdx = null;
                renderAllCells();
                root.focus();
                return true;
              },
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              cell.source = u.state.doc.toString();
              markDirty();
              if (cell.cell_type === "markdown" && showOutline) {
                renderSide();
              }
            }
          }),
          EditorView.domEventHandlers({
            focus: () => {
              const idx = doc?.cells.findIndex((c) => c.id === cell.id) ?? index;
              selectedIdx = idx;
              editingIdx = idx;
              main.querySelectorAll(".nb-cell-selected").forEach((n) => n.classList.remove("nb-cell-selected"));
              main.querySelector(`[data-cell-id="${CSS.escape(cell.id)}"]`)?.classList.add("nb-cell-selected");
            },
            blur: () => {
              if (cell.cell_type !== "markdown") {
                return;
              }
              setTimeout(() => {
                if (disposed || !doc) {
                  return;
                }
                const idx = doc.cells.findIndex((c) => c.id === cell.id);
                if (idx < 0 || editingIdx !== idx) {
                  return;
                }
                const cardEl = main.querySelector(`[data-cell-id="${CSS.escape(cell.id)}"]`);
                if (cardEl && cardEl.contains(document.activeElement)) {
                  return;
                }
                editingIdx = null;
                renderAllCells();
              }, 0);
            },
          }),
        ],
      }),
    });
    return view;
  };

  const renderCellGutter = (cell: NotebookCell) => {
    const gutter = main.querySelector<HTMLElement>(`[data-gutter-id="${CSS.escape(cell.id)}"]`);
    if (!gutter) {
      return;
    }
    const rt = runtime.get(cell.id);
    const label = rt?.running ? "*" : rt?.queued ? "…" : `${cell.execution_count ?? " "}`;
    const countEl = gutter.querySelector<HTMLElement>(".nb-count");
    if (countEl) {
      countEl.textContent = `[${label}]`;
      countEl.classList.toggle("nb-count-running", !!rt?.running);
    }
    const metaEl = main.querySelector<HTMLElement>(`[data-meta-id="${CSS.escape(cell.id)}"]`);
    if (metaEl) {
      if (rt?.running) {
        metaEl.textContent = "running…";
        metaEl.className = "nb-meta";
      } else if (rt?.durationMs !== undefined) {
        metaEl.textContent = `${rt.error ? "×" : "✓"} ${formatDuration(rt.durationMs)}`;
        metaEl.className = `nb-meta ${rt.error ? "nb-meta-err" : "nb-meta-ok"}`;
      } else {
        metaEl.textContent = "";
        metaEl.className = "nb-meta";
      }
    }
  };

  const updateCellOutputDOM = (cell: NotebookCell) => {
    const outBox = main.querySelector<HTMLElement>(`[data-outputs-id="${CSS.escape(cell.id)}"]`);
    if (!outBox) {
      return;
    }
    const rt = runtime.get(cell.id);
    if (cell.outputs.length === 0) {
      if (rt?.running) {
        const skel = el("div", "nb-skeleton");
        const h = rt.lastHeight ? Math.max(44, Math.min(rt.lastHeight, 440)) : 40;
        skel.style.height = `${h}px`;
        skel.append(el("span", "nb-skeleton-label", "Running…"));
        outBox.hidden = false;
        outBox.replaceChildren(skel);
        return;
      }
      outBox.replaceChildren();
      outBox.hidden = true;
      return;
    }
    const collapsed = rt?.collapsed ?? cell.metadata.collapsed === true;
    outBox.hidden = false;
    const toggle = makeButton(
      `nb-out-toggle${collapsed ? " nb-out-toggle-collapsed" : ""}`,
      collapsed ? "Show output" : "Hide",
      "Toggle output visibility",
      () => {
        const cur = runtime.get(cell.id) ?? { running: false, queued: false };
        const next = !(cur.collapsed ?? cell.metadata.collapsed === true);
        cur.collapsed = next;
        runtime.set(cell.id, cur);
        cell.metadata.collapsed = next;
        markDirty();
        updateCellOutputDOM(cell);
      },
    );
    const list = el("div", "nb-outputs-list");
    if (!collapsed) {
      for (const o of cell.outputs) {
        const shown = o && renderOutput(o);
        if (shown) {
          list.append(shown);
        }
      }
    }
    outBox.replaceChildren(toggle, list);
  };

  const makeInserter = (at: number) => {
    const row = el("div", "nb-inserter");
    row.append(
      makeButton("nb-ins-btn", "+ Code", "Insert code cell", () => insertCell(at, "code", true)),
      makeButton("nb-ins-btn", "+ Markdown", "Insert markdown cell", () => insertCell(at, "markdown", true)),
    );
    return row;
  };

  let scrollRaf = 0;
  const smoothScrollToCell = (idx: number) => {
    const target = main.querySelector<HTMLElement>(`[data-cell-idx="${idx}"]`);
    if (!target) {
      return;
    }
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
    }
    const start = main.scrollTop;
    const end = Math.max(0, main.scrollTop + target.getBoundingClientRect().top - main.getBoundingClientRect().top - 14);
    const dist = end - start;
    if (Math.abs(dist) < 2) {
      main.scrollTop = end;
      return;
    }
    const t0 = performance.now();
    const dur = Math.min(480, Math.max(240, Math.abs(dist) * 0.25));
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - (1 - p) ** 3;
      main.scrollTop = start + dist * ease;
      scrollRaf = p < 1 ? requestAnimationFrame(step) : 0;
    };
    scrollRaf = requestAnimationFrame(step);
  };

  const renderSide = () => {
    if (!showOutline && !showVars) {
      side.hidden = true;
      side.replaceChildren();
      return;
    }
    side.hidden = false;
    if (showOutline) {
      const head = el("div", "nb-side-head");
      head.append(el("span", "label", "OUTLINE"));
      const list = el("div", "nb-side-list");
      const items = doc ? extractOutline(doc) : [];
      if (items.length === 0) {
        list.append(el("div", "nb-side-empty", "No headings yet"));
      } else {
        for (const item of items) {
          const isCurrent = item.index === selectedIdx;
          const btn = el(
            "button",
            `nb-outline-item nb-outline-l${item.level}${isCurrent ? " nb-outline-active" : ""}`,
            item.text,
          );
          btn.type = "button";
          btn.addEventListener("click", () => {
            selectedIdx = item.index;
            renderAllCells();
            renderSide();
            smoothScrollToCell(item.index);
          });
          list.append(btn);
        }
      }
      side.replaceChildren(head, list);
      return;
    }
    const head = el("div", "nb-side-head");
    head.append(el("span", "label", "VARIABLES"));
    head.append(makeButton("nb-cell-btn", "↻", "Refresh variables", requestVars));
    const list = el("div", "nb-side-list");
    if (vars.length === 0) {
      list.append(el("div", "nb-side-empty", kernelState === "off" ? "Run a cell to inspect variables" : "No variables"));
    } else {
      const table = el("table", "nb-vars-table");
      for (const v of vars) {
        const tr = el("tr", "");
        tr.append(el("td", "nb-var-name", v.name), el("td", "nb-var-type", v.type), el("td", "nb-var-repr", v.repr));
        table.append(tr);
      }
      list.append(table);
    }
    side.replaceChildren(head, list);
  };

  const renderAllCells = () => {
    if (!doc) {
      return;
    }
    // Preserve live editors by detaching them before clearing `main`
    const aliveIds = new Set(doc.cells.map((c) => c.id));
    for (const [id, ed] of editors) {
      if (!aliveIds.has(id)) {
        ed.destroy();
        editors.delete(id);
      }
    }

    const page = el("div", "nb-page");
    page.append(makeInserter(0));

    doc.cells.forEach((cell, idx) => {
      const isSelected = idx === selectedIdx;
      const isEditing = idx === editingIdx;
      const card = el("div", `nb-cell nb-cell-${cell.cell_type}${isSelected ? " nb-cell-selected" : ""}`);
      card.dataset.cellId = cell.id;
      card.dataset.cellIdx = String(idx);
      card.addEventListener("click", () => {
        if (selectedIdx !== idx) {
          selectedIdx = idx;
          main.querySelectorAll(".nb-cell-selected").forEach((n) => n.classList.remove("nb-cell-selected"));
          card.classList.add("nb-cell-selected");
        }
      });

      const actions = el("div", "nb-cell-actions");
      if (cell.cell_type === "code") {
        actions.append(makeButton("nb-cell-btn", "", "Run cell (Shift+Enter)", () => runCellAt(idx, "stay"), "play"));
        actions.append(makeButton("nb-cell-btn", "", "Format cell (Shift+Alt+F)", () => void formatCell(cell), "format"));
      }
      actions.append(
        makeButton("nb-cell-btn", "", "Move cell up", () => moveCell(idx, -1), "up"),
        makeButton("nb-cell-btn", "", "Move cell down", () => moveCell(idx, 1), "down"),
        makeButton(
          "nb-cell-btn",
          cell.cell_type === "markdown" ? "Code" : "MD",
          cell.cell_type === "markdown" ? "Convert to code (y)" : "Convert to markdown (m)",
          () => convertCell(idx, cell.cell_type === "markdown" ? "code" : "markdown"),
        ),
        makeButton("nb-cell-btn", "", "Duplicate cell", () => duplicateCell(idx), "copy"),
      );
      if (cell.cell_type === "code" && cell.outputs.length > 0) {
        actions.append(
          makeButton(
            "nb-cell-btn",
            "",
            "Clear cell output",
            () => {
              cell.outputs = [];
              cell.execution_count = null;
              runtime.delete(cell.id);
              markDirty();
              updateCellOutputDOM(cell);
              renderCellGutter(cell);
            },
            "eyeOff",
          ),
        );
      }
      actions.append(makeButton("nb-cell-btn nb-cell-del", "", "Delete cell (dd)", () => deleteCell(idx), "trash"));
      card.append(actions);

      if (cell.cell_type === "markdown" && !isEditing) {
        const mdBox = el("div", "nb-markdown");
        mdBox.innerHTML = cell.source.trim()
          ? renderMarkdownWithMath(cell.source)
          : '<span class="nb-placeholder">Click to edit markdown…</span>';
        mdBox.addEventListener("click", (e) => {
          if ((e.target as Element).closest("a[href]")) {
            return;
          }
          selectedIdx = idx;
          editingIdx = idx;
          renderAllCells();
          editors.get(cell.id)?.focus();
        });
        card.append(mdBox);
      } else {
        const row = el("div", "nb-cell-row");
        const gutter = el("div", "nb-gutter");
        gutter.dataset.gutterId = cell.id;
        if (cell.cell_type === "code") {
          const runBtn = makeButton("nb-run-btn", "", "Run cell (Shift+Enter)", () => runCellAt(idx, "stay"), "play");
          const rt = runtime.get(cell.id);
          const count = el(
            "div",
            `nb-count${rt?.running ? " nb-count-running" : ""}`,
            `[${rt?.running ? "*" : rt?.queued ? "…" : (cell.execution_count ?? " ")}]`,
          );
          const meta = el("div", "nb-meta");
          meta.dataset.metaId = cell.id;
          if (rt?.durationMs !== undefined) {
            meta.textContent = `${rt.error ? "×" : "✓"} ${formatDuration(rt.durationMs)}`;
            meta.className = `nb-meta ${rt.error ? "nb-meta-err" : "nb-meta-ok"}`;
          }
          gutter.append(runBtn, count, meta);
        } else {
          gutter.append(el("div", "nb-count", cell.cell_type === "markdown" ? "MD" : "RAW"));
        }

        const frame = el("div", "nb-cell-frame");
        const editorHost = el("div", "nb-editor");
        let ed = editors.get(cell.id);
        if (!ed) {
          ed = createCellEditor(cell, idx);
          editors.set(cell.id, ed);
        }
        editorHost.append(ed.dom);
        frame.append(editorHost);
        if (cell.cell_type === "code") {
          const outBox = el("div", "nb-outputs");
          outBox.dataset.outputsId = cell.id;
          frame.append(outBox);
        }
        row.append(gutter, frame);
        card.append(row);
      }

      page.append(card);
      page.append(makeInserter(idx + 1));
    });

    main.replaceChildren(page);
    for (const c of doc.cells) {
      if (c.cell_type === "code") {
        updateCellOutputDOM(c);
      }
    }
  };

  const draw = async () => {
    const n = ++seq;
    let source: string | null = null;
    if (ctx.readText) {
      try {
        const res = await ctx.readText();
        source = res.content;
        mtime = res.mtime;
      } catch {
        source = null;
      }
    }
    if (source === null) {
      source =
        ctx.getContent?.() ??
        (await fetch(ctx.url).then(
          (r) => (r.ok ? r.text() : null),
          () => null,
        ));
    }
    if (n !== seq || disposed) {
      return;
    }
    const parsed = source === null ? null : parseNotebook(source);
    if (!parsed) {
      doc = null;
      toolbarHost.hidden = true;
      main.replaceChildren(el("pre", "nb-source nb-raw-fallback", source ?? "Can't read this file"));
      updateStatus();
      return;
    }
    doc = parsed;
    toolbarHost.hidden = false;
    dirty = false;
    selectedIdx = Math.min(selectedIdx, Math.max(0, doc.cells.length - 1));
    editingIdx = null;
    if (getOutlineAuto() && root.clientWidth >= 1150 && !showVars && extractOutline(doc).length > 0) {
      showOutline = true;
    }
    renderToolbar();
    renderAllCells();
    renderSide();
    updateStatus();
    connectKernel();
  };

  // Links inside rendered markdown/HTML open in the system browser instead of navigating the app.
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest("a[href]");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href")!;
      if (/^https?:\/\//i.test(href)) {
        ctx.openURL?.(href);
      }
    }
  });

  // Command-mode keyboard navigation (when focus is not inside a CodeMirror cell or input).
  root.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveNotebook();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest(".cm-editor") || target.tagName === "INPUT" || target.tagName === "SELECT") {
      return;
    }
    if (!doc) {
      return;
    }
    if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      runCellAt(selectedIdx, "advance");
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      runCellAt(selectedIdx, "stay");
    } else if (e.key === "Enter" && !e.altKey) {
      e.preventDefault();
      editingIdx = selectedIdx;
      renderAllCells();
      const c = doc.cells[selectedIdx];
      if (c) {
        editors.get(c.id)?.focus();
      }
    } else if ((e.key === "j" || e.key === "ArrowDown") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      selectCell(selectedIdx + 1, false);
      updateSelectionDOM();
    } else if ((e.key === "k" || e.key === "ArrowUp") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      selectCell(selectedIdx - 1, false);
      updateSelectionDOM();
    } else if (e.key === "c" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      copyCellAt(selectedIdx);
    } else if (e.key === "x" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      cutCellAt(selectedIdx);
    } else if (e.key === "v" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      pasteCellAfter(selectedIdx);
    } else if (e.key === "a" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      insertCell(selectedIdx, "code", false);
    } else if (e.key === "b" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      insertCell(selectedIdx + 1, "code", false);
    } else if (e.key === "m" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      convertCell(selectedIdx, "markdown");
    } else if (e.key === "y" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      convertCell(selectedIdx, "code");
    } else if (e.key === "r" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      convertCell(selectedIdx, "raw");
    } else if (e.key === "u" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      undoAction();
    } else if (e.key === "d" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (pendingD) {
        pendingD = false;
        if (dTimer) {
          clearTimeout(dTimer);
        }
        deleteCell(selectedIdx);
      } else {
        pendingD = true;
        dTimer = setTimeout(() => {
          pendingD = false;
        }, 600);
      }
    }
  });

  void draw();
  return {
    focus: () => root.focus(),
    status: () => statusText,
    isDirty: () => dirty,
    reload: () => {
      if (!dirty) {
        for (const ed of editors.values()) {
          ed.destroy();
        }
        editors.clear();
        void draw();
      } else {
        notify("File changed on disk — save or reopen to resolve", true);
      }
    },
    dispose: () => {
      disposed = true;
      seq++;
      flushWaiters();
      if (toastTimer) {
        clearTimeout(toastTimer);
      }
      if (dTimer) {
        clearTimeout(dTimer);
      }
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
      }
      for (const ed of editors.values()) {
        ed.destroy();
      }
      editors.clear();
      sock?.close();
      sock = null;
      schemeObserver.disconnect();
      queueMicrotask(() => toolbarUnmount());
      root.remove();
    },
  };
}

registerViewer({ id: "notebook", exts: ["ipynb"], mount: mountNotebook });

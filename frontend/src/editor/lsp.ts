// Language servers over the Wails "lsp" stream (ADR-0009): a transport adapter for @codemirror/lsp-client.
// Go frames the JSON with Content-Length, so the stream carries one bare message per frame.
import { StateEffect, StateField, type ChangeSet, type Extension, type Text } from "@codemirror/state";
import { getIndentUnit, indentUnit } from "@codemirror/language";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import {
  LSPClient,
  LSPPlugin,
  Workspace,
  findReferencesKeymap,
  formatKeymap,
  hoverTooltips,
  jumpToDefinitionKeymap,
  languageServerExtensions,
  renameKeymap,
  serverDiagnostics,
  signatureHelp,
  type Transport,
  type WorkspaceFile,
} from "@codemirror/lsp-client";
import DOMPurify from "dompurify";
import { backend } from "../core/backend";
import { serverFor, userServerCommand } from "../lang/registry";
import type { Loc } from "../core/quickfix";
import { diagnosticsFor, dropDiagnostics, type Published } from "./diagnostics";
import { withPullDiagnostics } from "./pull";
import { inlayHints } from "./inlay";
import { lspCompletion } from "./completion";
import { documentHighlight } from "./highlight";
import { SEMANTIC_CAPABILITY, semanticTokens } from "./semantic";
import { currentPlatform, type PlatformId } from "./platform";
import { fileSettings, settings, type Settings } from "../core/settings";

const enc = new TextEncoder();
const dec = new TextDecoder();

export const fileUri = (root: string, path = "") =>
  "file://" + [...root.split("/"), ...path.split("/").filter(Boolean)].map(encodeURIComponent).join("/");

export type Stream = Pick<
  WebSocket,
  "readyState" | "send" | "close" | "onopen" | "onmessage" | "onclose" | "onerror" | "binaryType"
>;

// Messages sent before the stream is open wait in a queue; the first frame is {ws, lang}.
// What servers are told about themselves: the inlay hints they leave off by default (shown only with
// "inlayHints" in settings.json). gopls asks through workspace/configuration, TypeScript gets didChangeConfiguration.
const GOPLS = {
  semanticTokens: true, // off by default in some versions
  hints: {
    assignVariableTypes: true,
    compositeLiteralFields: true,
    constantValues: true,
    functionTypeParameters: true,
    parameterNames: true,
    rangeVariableTypes: true,
  },
};
const TS_HINTS = {
  inlayHints: {
    includeInlayParameterNameHints: "all",
    includeInlayFunctionParameterTypeHints: true,
    includeInlayVariableTypeHints: true,
    includeInlayPropertyDeclarationTypeHints: true,
    includeInlayFunctionLikeReturnTypeHints: true,
    includeInlayEnumMemberValueHints: true,
  },
};
const SERVER_SETTINGS = { typescript: TS_HINTS, javascript: TS_HINTS };

// roslyn's --autoLoadProjects looks in the workspace folders; lsp-client only sends rootUri
export function addWorkspaceFolder(msg: string): string {
  if (!msg.includes('"initialize"')) {
    return msg;
  }
  const m = JSON.parse(msg);
  const p = m.params;
  if (m.method !== "initialize" || !p?.rootUri) {
    return msg;
  }
  p.workspaceFolders = [{ uri: p.rootUri, name: p.rootUri.slice(p.rootUri.lastIndexOf("/") + 1) }];
  p.capabilities = { ...p.capabilities, workspace: { ...p.capabilities?.workspace, workspaceFolders: true } };
  return JSON.stringify(m);
}

// lsp-client answers every server request with "not implemented", so workspace/applyEdit (sent by commands of
// code actions) and workspace/configuration are answered here; apply resolves to whether the edit was made.
export function streamTransport(
  sock: Stream,
  hello: object,
  onClose: () => void,
  apply: (e: WorkspaceEdit) => Promise<boolean> = async () => false,
): Transport {
  const handlers = new Set<(m: string) => void>();
  const queue: string[] = [];
  sock.binaryType = "arraybuffer";
  sock.onopen = () => {
    sock.send(enc.encode(JSON.stringify(hello)));
    for (const m of queue.splice(0)) {
      sock.send(enc.encode(m));
    }
  };
  sock.onmessage = (ev) => {
    const text = typeof ev.data === "string" ? ev.data : dec.decode(ev.data as ArrayBuffer);
    const req =
      text.includes('"workspace/applyEdit"') ||
      text.includes('"workspace/configuration"') ||
      text.includes('"window/showDocument"')
        ? JSON.parse(text)
        : null;
    const reply = (result: unknown) => sock.send(enc.encode(JSON.stringify({ jsonrpc: "2.0", id: req.id, result })));
    if (req?.method === "workspace/applyEdit" && req.id !== undefined) {
      return void apply(req.params.edit).then(
        (applied) => reply({ applied }),
        () => reply({ applied: false }),
      );
    }
    if (req?.method === "workspace/configuration" && req.id !== undefined) {
      return void reply(req.params.items.map((i: { section?: string }) => (i.section === "gopls" ? GOPLS : null)));
    }
    // Copilot sends window/showDocument during finishDeviceFlow and falls back to OS `open` when not implemented;
    // the sign-in dialog opens GitHub only when the user asks, after seeing the device code.
    if (req?.method === "window/showDocument" && req.id !== undefined && (hello as { lang?: string }).lang === "copilot") {
      return void reply({ success: true });
    }
    handlers.forEach((h) => h(text));
  };
  sock.onclose = onClose;
  return {
    send(m) {
      if ((hello as { lang?: string }).lang === "roslyn") {
        m = addWorkspaceFolder(m);
      }
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(enc.encode(m));
      } else if (sock.readyState === WebSocket.CONNECTING) {
        queue.push(m);
      } else {
        throw new Error("lsp stream closed");
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
}

// A file URI as the shell's path: workspace-relative inside root, absolute outside (the Go stdlib and module
// cache, which Go reads only below its library roots and the editor shows read-only). null if not a file URI.
export function uriPath(root: string, uri: string): string | null {
  if (!uri.startsWith("file:///")) {
    return null;
  }
  const prefix = fileUri(root) + "/";
  const rel = uri.startsWith(prefix);
  return (
    (rel ? "" : "/") +
    uri
      .slice(rel ? prefix.length : 8)
      .split("/")
      .map(decodeURIComponent)
      .join("/")
  );
}

// The shell registers how to show a file (workspace-relative path) so jumps can cross files (null if it can't),
// and how to apply a server's edit to the files.
export interface Host {
  display(path: string): Promise<EditorView | null>;
  apply(edit: WorkspaceEdit): Promise<boolean>;
}
const hosts = new Map<string, Host>();
export const setLspHost = (ws: string, h: Host) => void hosts.set(ws, h);

// window/showMessage goes to the status line instead of a banner over the code.
type Show = (text: string, level: "error" | "warning" | "info") => void;
const messages = new Map<string, Show>();
export const setLspMessages = (ws: string, f: Show) => void messages.set(ws, f);

class OpenFile implements WorkspaceFile {
  views: EditorView[] = [];
  version = 0;
  constructor(
    readonly uri: string,
    readonly languageId: string,
    public doc: Text,
  ) {}
  getView(main?: EditorView) {
    return main && this.views.includes(main) ? main : (this.views[0] ?? null);
  }
}

// Like the default workspace, but one file may be open in several panes (splits), and jumps open files in the shell.
export class Files extends Workspace {
  files: OpenFile[] = [];
  constructor(
    client: LSPClient,
    private ws: string,
    private root: string,
  ) {
    super(client);
  }

  syncFiles() {
    const out: { file: OpenFile; prevDoc: Text; changes: ChangeSet }[] = [];
    for (const file of this.files) {
      // Panes of one buffer hold the same doc, so one view's changes are the file's; the others just drop theirs.
      let changes: ChangeSet | null = null;
      for (const v of file.views) {
        const plugin = LSPPlugin.get(v);
        if (!plugin) {
          continue;
        }
        if (!changes && !plugin.unsyncedChanges.empty) {
          changes = plugin.unsyncedChanges;
        }
        plugin.clear();
      }
      if (!changes) {
        continue;
      }
      out.push({ file, prevDoc: file.doc, changes });
      file.doc = file.views[0].state.doc;
      file.version++;
    }
    return out;
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    const file = this.files.find((f) => f.uri === uri);
    if (file) {
      return void (file.views.includes(view) || file.views.push(view));
    }
    const f = new OpenFile(uri, languageId, view.state.doc);
    f.views.push(view);
    this.files.push(f);
    this.client.didOpen(f);
  }

  closeFile(uri: string, view: EditorView) {
    const file = this.files.find((f) => f.uri === uri);
    if (!file) {
      return;
    }
    file.views = file.views.filter((v) => v !== view);
    if (file.views.length) {
      return;
    }
    this.files = this.files.filter((f) => f !== file);
    this.client.didClose(uri);
  }

  async displayFile(uri: string) {
    const path = uriPath(this.root, uri);
    return path === null ? null : ((await hosts.get(this.ws)?.display(path)) ?? null);
  }
}

interface LspRange {
  start: { line: number; character: number };
  end: { line: number; character: number };
}

// A quickfix location without its text (the caller fills it in); null for a URI that isn't a file.
function toLoc(root: string, uri: string, range: LspRange): Loc | null {
  const path = uriPath(root, uri);
  const { start, end } = range;
  if (path === null) {
    return null;
  }
  const len = end.line === start.line ? end.character - start.character : 0;
  return { path, line: start.line + 1, col: start.character, len, text: "" };
}

const present = (l: Loc | null): l is Loc => l !== null;

// References to the symbol at the cursor, as quickfix locations without text (the caller fills it in). null: no server.
export async function references(view: EditorView, root: string): Promise<Loc[] | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  plugin.client.sync();
  const res = await plugin.client.request<any, { uri: string; range: LspRange }[] | null>("textDocument/references", {
    textDocument: { uri: plugin.uri },
    position: plugin.toPosition(view.state.selection.main.head),
    context: { includeDeclaration: true },
  });
  return (res ?? []).map((r) => toLoc(root, r.uri, r.range)).filter(present);
}

interface CallItem {
  name: string;
  uri: string;
  range: LspRange;
  selectionRange: LspRange;
}

// The callers (where they call it) or the callees (where they are defined) of the function at the cursor, as quickfix
// locations without text. null: no server; throws if the server has no call hierarchy.
export async function callHierarchy(view: EditorView, root: string, dir: "incoming" | "outgoing"): Promise<Loc[] | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  const { client } = plugin;
  if (!client.serverCapabilities?.callHierarchyProvider) {
    throw new Error("This language server has no call hierarchy");
  }
  client.sync();
  const items = await client.request<object, CallItem[] | null>("textDocument/prepareCallHierarchy", {
    textDocument: { uri: plugin.uri },
    position: plugin.toPosition(view.state.selection.main.head),
  });
  if (!items?.length) {
    return [];
  }
  if (dir === "incoming") {
    const calls = await client.request<object, { from: CallItem; fromRanges: LspRange[] }[] | null>(
      "callHierarchy/incomingCalls",
      { item: items[0] },
    );
    return (calls ?? []).flatMap((c) => c.fromRanges.map((r) => toLoc(root, c.from.uri, r))).filter(present);
  }
  const calls = await client.request<object, { to: CallItem }[] | null>("callHierarchy/outgoingCalls", { item: items[0] });
  return (calls ?? []).map((c) => toLoc(root, c.to.uri, c.to.selectionRange)).filter(present);
}

// A symbol from documentSymbol or workspace/symbol, as a place to jump to (path as uriPath gives it).
export interface Sym {
  name: string;
  kind: number;
  container: string;
  path: string;
  line: number;
  col: number;
}

type Range = { start: { line: number; character: number } };
type DocSym = { name: string; kind: number; selectionRange: Range; children?: DocSym[] };
type SymInfo = { name: string; kind: number; containerName?: string; location: { uri: string; range?: Range } };

// Both result shapes as one flat list: hierarchical DocumentSymbols (children named after their parent) or SymbolInformation.
export function flatSymbols(res: (DocSym | SymInfo)[] | null, root: string, path: string): Sym[] {
  const out: Sym[] = [];
  const walk = (s: DocSym | SymInfo, container: string) => {
    if ("location" in s) {
      const p = uriPath(root, s.location.uri);
      const at = s.location.range?.start ?? { line: 0, character: 0 }; // WorkspaceSymbol may come without a range
      if (p !== null) {
        out.push({ name: s.name, kind: s.kind, container: s.containerName ?? "", path: p, line: at.line + 1, col: at.character });
      }
      return;
    }
    const at = s.selectionRange.start;
    out.push({ name: s.name, kind: s.kind, container, path, line: at.line + 1, col: at.character });
    for (const c of s.children ?? []) {
      walk(c, s.name);
    }
  };
  for (const s of res ?? []) {
    walk(s, "");
  }
  return out;
}

export const hasLsp = (view: EditorView) => !!LSPPlugin.get(view)?.client.connected;

type Position = { line: number; character: number };
type TextEdit = { range: { start: Position; end: Position }; newText: string };
type ResourceOp = { kind: "create" | "delete"; uri: string } | { kind: "rename"; oldUri: string; newUri: string };
export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | ResourceOp)[];
}

export type FileOp =
  | { kind: "edit"; path: string; edits: TextEdit[] }
  | { kind: "create"; path: string }
  | { kind: "delete"; path: string }
  | { kind: "rename"; from: string; to: string };

// The edit as steps in order, paths as uriPath gives them. Files are only created, renamed or deleted
// inside the folder (a relative path): a server can't touch anything else.
export function fileOps(root: string, edit: WorkspaceEdit): FileOp[] {
  const textEdit = (uri: string, edits: TextEdit[]): FileOp[] => {
    const path = uriPath(root, uri);
    return path === null || !edits.length ? [] : [{ kind: "edit", path, edits }];
  };
  const inside = (uri: string) => {
    const p = uriPath(root, uri);
    return p === null || p.startsWith("/") ? null : p;
  };
  if (!edit.documentChanges) {
    return Object.entries(edit.changes ?? {}).flatMap(([uri, edits]) => textEdit(uri, edits));
  }
  return edit.documentChanges.flatMap((c): FileOp[] => {
    if ("textDocument" in c) {
      return textEdit(c.textDocument.uri, c.edits);
    }
    if (c.kind === "rename") {
      const from = inside(c.oldUri),
        to = inside(c.newUri);
      return from === null || to === null ? [] : [{ kind: "rename", from, to }];
    }
    const path = inside(c.uri);
    return path === null ? [] : [{ kind: c.kind, path }];
  });
}

// LSP edits as changes to doc, in order. Both count characters in UTF-16 units.
export function toChanges(doc: Text, edits: TextEdit[]) {
  const at = (p: Position) => {
    if (p.line >= doc.lines) {
      return doc.length;
    }
    const l = doc.line(p.line + 1);
    return Math.min(l.from + p.character, l.to);
  };
  return edits.map((e) => ({ from: at(e.range.start), to: at(e.range.end), insert: e.newText })).sort((a, b) => a.from - b.from);
}

// Whether the symbol at the cursor can be renamed (via prepareRename when supported).
export async function canRename(view: EditorView): Promise<boolean> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return false;
  }
  const provider = plugin.client.serverCapabilities?.renameProvider;
  if (!provider) {
    return false;
  }
  if (typeof provider !== "object" || !provider.prepareProvider) {
    return true;
  }
  plugin.client.sync();
  const pos = plugin.toPosition(view.state.selection.main.head);
  try {
    const res = await plugin.client.request<any, unknown>("textDocument/prepareRename", {
      textDocument: { uri: plugin.uri },
      position: pos,
    });
    return res !== null && res !== undefined;
  } catch {
    return false;
  }
}

// The rename of the symbol at the cursor; null: no server.
export async function renameAt(view: EditorView, newName: string): Promise<WorkspaceEdit | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  plugin.client.sync();
  const pos = plugin.toPosition(view.state.selection.main.head);
  return (
    (await plugin.client.request<any, WorkspaceEdit | null>("textDocument/rename", {
      textDocument: { uri: plugin.uri },
      position: pos,
      newName,
    })) ?? {}
  );
}

type Command = { title: string; command: string; arguments?: unknown[] };
export type CodeAction = { title: string; kind?: string; edit?: WorkspaceEdit; command?: Command; data?: unknown };

// Code actions for the selection (the cursor in normal mode), with the diagnostics on its lines so quick fixes come too.
// A bare Command comes back as an action that only runs it. null: no server.
export async function codeActions(view: EditorView, ws: string): Promise<CodeAction[] | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  plugin.client.sync();
  const { from, to } = view.state.selection.main;
  const range = { start: plugin.toPosition(from), end: plugin.toPosition(to) };
  const diagnostics = diagnosticsFor(ws)
    .forUri(plugin.uri)
    .filter((d) => d.line >= range.start.line && d.line <= range.end.line)
    .map((d) => d.raw);
  const res = await plugin.client.request<any, (CodeAction | Command)[] | null>("textDocument/codeAction", {
    textDocument: { uri: plugin.uri },
    range,
    context: { diagnostics },
  });
  return (res ?? []).map((a) => (typeof a.command === "string" ? { title: a.title, command: a as Command } : (a as CodeAction)));
}

// Servers that work out an action's edit only when it is picked (TypeScript's refactors) send it without one:
// codeAction/resolve fills it in. Actions that have their edit, or servers that can't resolve, stay as they are.
export async function resolveAction(view: EditorView, a: CodeAction): Promise<CodeAction> {
  if (a.edit) {
    return a;
  }
  const client = LSPPlugin.get(view)?.client;
  const provider = client?.serverCapabilities?.codeActionProvider;
  if (!client || typeof provider !== "object" || !provider.resolveProvider) {
    return a;
  }
  return (await client.request<CodeAction, CodeAction | null>("codeAction/resolve", a)) ?? a;
}

// Runs an action's command on the server; its edits come back through workspace/applyEdit.
export async function runCommand(view: EditorView, c: Command) {
  await LSPPlugin.get(view)?.client.request("workspace/executeCommand", { command: c.command, arguments: c.arguments });
}

export async function applyCodeAction(
  view: EditorView,
  action: CodeAction,
  applyEdit: (edit: WorkspaceEdit) => Promise<unknown>,
) {
  const resolved = await resolveAction(view, action);
  if (resolved.edit) {
    await applyEdit(resolved.edit);
  }
  if (resolved.command) {
    await runCommand(view, resolved.command);
  }
}

// K: the server's hover text at the cursor, as a tooltip until the cursor moves, the text changes or Esc.
const setHover = StateEffect.define<Tooltip | null>();
const hoverField = StateField.define<Tooltip | null>({
  create: () => null,
  update(t, tr) {
    for (const e of tr.effects) {
      if (e.is(setHover)) {
        return e.value;
      }
    }
    return tr.docChanged || tr.selection ? null : t;
  },
  provide: (f) => showTooltip.from(f),
});
const hoverEsc = EditorView.domEventHandlers({
  keydown(e, view) {
    if (e.key === "Escape" && view.state.field(hoverField, false)) {
      view.dispatch({ effects: setHover.of(null) });
    }
    return false;
  },
});
export const lspHoverExtension: Extension = [hoverField, hoverEsc];

type Marked = string | { language: string; value: string } | { kind: string; value: string };

// Resolves to false when the server has nothing to show, null without a server.
export async function showHover(view: EditorView): Promise<boolean | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  plugin.client.sync();
  const pos = view.state.selection.main.head;
  const res = await plugin.client.request<any, { contents: Marked | Marked[] } | null>("textDocument/hover", {
    textDocument: { uri: plugin.uri },
    position: plugin.toPosition(pos),
  });
  const html = (c: Marked | Marked[]): string => {
    if (Array.isArray(c)) {
      return c.map(html).join("");
    }
    if (typeof c === "string") {
      return plugin.docToHTML(c, "markdown");
    }
    return "kind" in c
      ? plugin.docToHTML(c as { kind: "markdown" | "plaintext"; value: string })
      : plugin.docToHTML("```" + c.language + "\n" + c.value + "\n```", "markdown");
  };
  const body = res && html(res.contents);
  if (!body?.trim()) {
    return false;
  }
  const tip: Tooltip = {
    pos,
    above: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-lsp-hover-tooltip cm-lsp-documentation";
      dom.innerHTML = body;
      return { dom };
    },
  };
  if (view.state.selection.main.head === pos) {
    view.dispatch({ effects: setHover.of(tip) });
  }
  return true;
}

// The symbols of the view's file; null: no server.
export async function documentSymbols(view: EditorView, root: string): Promise<Sym[] | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  plugin.client.sync();
  const res = await plugin.client.request<any, (DocSym | SymInfo)[] | null>("textDocument/documentSymbol", {
    textDocument: { uri: plugin.uri },
  });
  return flatSymbols(res, root, uriPath(root, plugin.uri) ?? "");
}

// Symbols matching query across the project (and what the server adds, like the stdlib); null: no server.
export async function workspaceSymbols(view: EditorView, root: string, query: string): Promise<Sym[] | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin?.client.connected) {
    return null;
  }
  const res = await plugin.client.request<any, SymInfo[] | null>("workspace/symbol", { query });
  return flatSymbols(res, root, "");
}

export type ExternalFormatter = (path: string, content: string) => Promise<string>;
export type FormatResult = "lsp" | "external" | "skipped" | "none";

export interface FormatOptions {
  path?: string;
  force?: boolean;
  runExternal?: ExternalFormatter;
  timeoutMs?: number;
  isCurrent?: () => boolean;
}

// Minimal single-range replacement from `before` to `after` so cursor and scroll stay put on external formatting.
function minimalChange(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) {
    return null;
  }
  let from = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (from < maxPrefix && before.charCodeAt(from) === after.charCodeAt(from)) {
    from++;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > from && afterEnd > from && before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)) {
    beforeEnd--;
    afterEnd--;
  }
  return { from, to: beforeEnd, insert: after.slice(from, afterEnd) };
}

async function withFormatTimeout<T>(p: Promise<T>, ms: number, force: boolean, fallback: T): Promise<T> {
  if (ms <= 0) {
    if (force) {
      throw new Error("formatter timed out");
    }
    return fallback;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p.catch((e) => {
        if (force) {
          throw e;
        }
        return fallback;
      }),
      new Promise<T>((r, rej) => {
        timer = setTimeout(() => (force ? rej(new Error("formatter timed out")) : r(fallback)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Formats the document through the language server (if connected and capable), falling back to a configured
// external formatter (e.g. clang-format). Gives up after 2 s on save so a hung tool can't block saving.
export async function formatDocument(view: EditorView, opts: FormatOptions = {}): Promise<FormatResult> {
  if (view.state.readOnly) {
    return "none";
  }
  const plugin = LSPPlugin.get(view);
  const filePath = opts.path ?? plugin?.uri ?? null;
  const fs = fileSettings(filePath);
  if (!opts.force && !fs.formatOnSave) {
    return "none";
  }
  const initialDoc = view.state.doc;
  const isAlive = () => view.state.doc === initialDoc && (!opts.isCurrent || opts.isCurrent());
  const budgetMs = opts.timeoutMs ?? (opts.force ? 3500 : 2000);
  const deadline = Date.now() + budgetMs;
  let lspError: unknown;

  if (plugin?.client.connected && plugin.client.serverCapabilities?.documentFormattingProvider) {
    const { client, uri } = plugin;
    client.sync();
    let lspCancelled = false;
    const job = client.withMapping(async (mapping): Promise<FormatResult> => {
      const edits = await client.request<any, { range: { start: any; end: any }; newText: string }[] | null>(
        "textDocument/formatting",
        {
          textDocument: { uri },
          options: { tabSize: getIndentUnit(view.state), insertSpaces: !view.state.facet(indentUnit).includes("\t") },
        },
      );
      if (lspCancelled || !isAlive()) {
        return "skipped";
      }
      if (!edits?.length) {
        return "lsp";
      }
      const changed = mapping.getMapping(uri);
      const changes: { from: number; to: number; insert: string }[] = [];
      for (const e of edits) {
        let from = mapping.mapPosition(uri, e.range.start),
          to = mapping.mapPosition(uri, e.range.end);
        if (changed) {
          if (changed.touchesRange(from, to)) {
            return "skipped";
          } // edited meanwhile: skip rather than clobber
          from = changed.mapPos(from, 1);
          to = changed.mapPos(to, -1);
        }
        changes.push({ from, to, insert: e.newText });
      }
      view.dispatch({ changes, userEvent: "format" });
      return "lsp";
    });
    try {
      const res = await withFormatTimeout<FormatResult>(job, deadline - Date.now(), !!opts.force, "none");
      if (res !== "none") {
        return res;
      }
    } catch (e) {
      if (!opts.force) {
        throw e;
      }
      lspError = e;
    } finally {
      lspCancelled = true;
    }
  }

  if (!isAlive()) {
    return "skipped"; // edited or switched while LSP was running: do not format another buffer
  }
  const command = fs.formatter?.trim();
  const remaining = opts.force ? budgetMs : deadline - Date.now();
  if (!command || !opts.runExternal || !opts.path || remaining <= 0) {
    if (lspError !== undefined) {
      throw lspError;
    }
    return "none";
  }
  const before = initialDoc.toString();
  const run = opts.runExternal(opts.path, before).catch((e) => {
    throw withInstallHint(e);
  });
  const formatted = await withFormatTimeout<string | null>(run, remaining, !!opts.force, null);
  if (formatted === null) {
    return "none";
  }
  // Compare Text object identity and buffer ownership so switching tabs (even between empty buffers) does not clobber.
  if (!isAlive()) {
    return "skipped"; // edited or switched meanwhile: skip rather than clobber
  }
  const change = minimalChange(before, formatted);
  if (change) {
    view.dispatch({ changes: change, userEvent: "format" });
  }
  return "external";
}

// "formatter not found: shfmt" gets the install command when we know one.
function withInstallHint(e: unknown): unknown {
  const m = /formatter not found: (\S+)/.exec(e instanceof Error ? e.message : String(e));
  const hint = m ? installHint(m[1]) : "";
  return hint ? new Error(`${m![1]} is not installed: ${hint}`) : e;
}

// Formats the document before saving; gives up after 2 s so a hung server or formatter can't block saving.
export async function formatBeforeSave(view: EditorView, opts: Omit<FormatOptions, "force"> = {}): Promise<void> {
  await formatDocument(view, { ...opts, force: false });
}

const reconnects = new Map<string, () => void>(); // "ws:server" → connect again, for a server that was installed meanwhile
const missing = new Set<string>(); // "ws:server" whose server isn't installed or whose workspace closed: don't retry

type PlatformMap = {
  darwin?: string;
  windows?: string;
  "linux-arch"?: string;
  "linux-debian"?: string;
  "linux-fedora"?: string;
  linux?: string;
  all?: string;
};

// How to get each server, for the message when it is missing, tailored to macOS, Windows, and Linux distros.
const INSTALL_TABLE: Record<string, PlatformMap> = {
  gopls: { all: "go install golang.org/x/tools/gopls@latest" },
  dlv: { all: "go install github.com/go-delve/delve/cmd/dlv@latest" },
  ts: { all: "npm i -g typescript-language-server typescript" },
  html: { all: "npm i -g vscode-langservers-extracted" },
  css: { all: "npm i -g vscode-langservers-extracted" },
  json: { all: "npm i -g vscode-langservers-extracted" },
  yaml: { all: "npm i -g yaml-language-server" },
  pyright: { all: "npm i -g pyright" },
  roslyn: { all: "dotnet tool install --global roslyn-language-server --prerelease" },
  debugpy: { all: "pip install debugpy" },
  netcoredbg: {
    darwin: "no official Apple Silicon build: build github.com/Samsung/netcoredbg from source and put netcoredbg in PATH",
    windows: "download netcoredbg from github.com/Samsung/netcoredbg/releases and put it in PATH",
    linux: "download netcoredbg from github.com/Samsung/netcoredbg/releases and put it in PATH",
  },
  "rust-analyzer": { all: "rustup component add rust-analyzer" },
  copilot: { all: "npm i -g @github/copilot-language-server" },
  dockerfile: { all: "npm i -g dockerfile-language-server-nodejs" },
  vue: { all: "npm i -g @vue/language-server" },
  svelte: { all: "npm i -g svelte-language-server" },
  nim: { all: "nimble install nimlangserver" },
  elixir: {
    darwin: "brew install elixir-ls",
    windows:
      "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases, keep the release files together, and create elixir-ls.bat next to language_server.bat that calls it, then put elixir-ls.bat on PATH",
    "linux-arch":
      "install elixir-ls from the AUR (for example yay -S elixir-ls), or use the release from github.com/elixir-lsp/elixir-ls/releases",
    linux: "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases and put language_server.sh on PATH as elixir-ls",
  },
  terraform: {
    darwin: "brew install hashicorp/tap/terraform-ls",
    windows: "winget install Hashicorp.TerraformLanguageServer",
    "linux-arch":
      "install terraform-ls from the AUR (for example yay -S terraform-ls), or install it from github.com/hashicorp/terraform-ls/releases",
    linux: "install terraform-ls from github.com/hashicorp/terraform-ls/releases",
  },

  tinymist: {
    darwin: "brew install tinymist",
    windows: "winget install tinymist",
    "linux-arch": "sudo pacman -S tinymist",
    "linux-fedora": "sudo dnf install tinymist",
    "linux-debian": "cargo install --locked tinymist, or brew install tinymist",
    linux: "cargo install --locked tinymist",
  },
  typst: {
    darwin: "brew install typst",
    windows: "winget install typst",
    "linux-arch": "sudo pacman -S typst",
    "linux-fedora": "sudo dnf install typst",
    "linux-debian": "sudo apt install typst",
    linux: "cargo install --locked typst-cli",
  },
  texlab: {
    darwin: "brew install texlab",
    windows: "winget install texlab",
    "linux-arch": "sudo pacman -S texlab",
    "linux-fedora": "sudo dnf install texlab",
    "linux-debian": "sudo apt install texlab",
    linux: "cargo install --locked --git https://github.com/latex-lsp/texlab.git",
  },
  tectonic: {
    darwin: "brew install tectonic",
    windows: "winget install tectonic",
    "linux-arch": "sudo pacman -S tectonic",
    "linux-fedora": "sudo dnf install tectonic",
    "linux-debian": "sudo apt install tectonic",
    linux: "cargo install --locked tectonic",
  },
  clangd: {
    darwin: "xcode-select --install, or brew install llvm",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S clang",
    "linux-fedora": "sudo dnf install clang-tools-extra",
    "linux-debian": "sudo apt install clangd",
    linux: "install clangd with your package manager",
  },
  shfmt: {
    darwin: "brew install shfmt",
    windows: "winget install mvdan.shfmt",
    "linux-arch": "sudo pacman -S shfmt",
    linux: "install shfmt with your package manager",
  },
  ruff: {
    darwin: "brew install ruff",
    windows: "winget install astral-sh.ruff",
    "linux-arch": "sudo pacman -S ruff",
    linux: "pipx install ruff",
  },
  stylua: {
    darwin: "brew install stylua",
    windows: "scoop install stylua",
    "linux-arch": "sudo pacman -S stylua",
    linux: "cargo install stylua",
  },
  prettier: { all: "npm i -g prettier" },
  "clang-format": {
    darwin: "brew install clang-format",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S clang",
    linux: "install clang-format with your package manager",
  },
  jdtls: {
    darwin: "brew install jdtls",
    windows: "winget install EclipseAdoptium.Temurin.21.JDK or scoop install jdtls",
    "linux-arch": "sudo pacman -S jdtls",
    "linux-fedora": "sudo dnf install jdtls",
    "linux-debian": "sudo apt install jdtls",
    linux: "install jdtls with your package manager",
  },
  taplo: {
    darwin: "brew install taplo",
    windows: "winget install taplo",
    "linux-arch": "sudo pacman -S taplo-cli",
    "linux-fedora": "sudo dnf install taplo",
    "linux-debian": "cargo install taplo-cli --locked --features lsp",
    linux: "cargo install taplo-cli --locked --features lsp",
  },
  "lldb-dap": {
    darwin: "xcode-select --install or brew install llvm",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S lldb",
    "linux-fedora": "sudo dnf install lldb",
    "linux-debian": "sudo apt install lldb",
    linux: "install lldb with your package manager",
  },
  marksman: {
    darwin: "brew install marksman",
    windows: "scoop install marksman",
    "linux-arch": "sudo pacman -S marksman",
    linux: "brew install marksman, or download it from github.com/artempyanykh/marksman/releases",
  },
  "lua-language-server": {
    darwin: "brew install lua-language-server",
    windows: "winget install sumneko.lua or scoop install lua-language-server",
    "linux-arch": "sudo pacman -S lua-language-server",
    "linux-fedora": "sudo dnf install lua-language-server",
    "linux-debian": "sudo apt install lua-language-server, or brew install lua-language-server",
    linux: "install lua-language-server with your package manager",
  },
  harper: {
    darwin: "brew install harper",
    windows: "cargo install harper-ls",
    "linux-arch": "sudo pacman -S harper",
    linux: "cargo install harper-ls",
  },
  "harper-ls": {
    darwin: "brew install harper",
    windows: "cargo install harper-ls",
    "linux-arch": "sudo pacman -S harper",
    linux: "cargo install harper-ls",
  },
};

// The executable the built-in command starts, where the server name is not the binary (app/lsp.go has the commands).
const DEFAULT_BIN: Record<string, string> = {
  ts: "typescript-language-server",
  html: "vscode-html-language-server",
  css: "vscode-css-language-server",
  json: "vscode-json-language-server",
  pyright: "pyright-langserver",
  roslyn: "roslyn-language-server",
  yaml: "yaml-language-server",
  dockerfile: "docker-langserver",
  vue: "vue-language-server",
  svelte: "svelteserver",
  elixir: "elixir-ls",
  nim: "nimlangserver",
  terraform: "terraform-ls",
  harper: "harper-ls",
  copilot: "copilot-language-server",
};

// An npm-registry server, installed with the manager from settings.json. A distro's npm keeps its global folder for root,
// and the install terminal runs one command: no password prompt, only EACCES. So npm and pnpm go to ~/.local, which is
// on the servers' PATH. pnpm insists that folder is on PATH, also after a login profile reset it; "=~" would not expand.
function forPlatform(cmd: string, platform: PlatformId, pm: Settings["packageManager"]): string {
  const pkgs = /^npm i -g (.+)$/.exec(cmd)?.[1];
  if (!pkgs) {
    return cmd;
  }
  // shortcut: Windows gets the plain global install, untested; pnpm may want "pnpm setup" there first
  if (pm === "bun" || platform === "windows") {
    return pm === "npm" ? cmd : `${pm} add -g ${pkgs}`;
  }
  if (pm === "npm") {
    return `npm i -g --prefix ~/.local ${pkgs}`;
  }
  // it imports a package it does not declare: with pnpm's strict node_modules it installs, then dies on start
  const linker = pkgs === "yaml-language-server" ? "--config.node-linker=hoisted " : "";
  return `env PATH="$HOME/.local/bin:$PATH" pnpm add -g --config.global-bin-dir="$HOME/.local/bin" ${linker}${pkgs}`;
}

export function installHint(
  server: string,
  platform: PlatformId = currentPlatform(),
  pm: Settings["packageManager"] = settings().packageManager,
): string {
  const cmd = userServerCommand(server)?.trim().split(/\s+/)[0];
  const entry = Object.prototype.hasOwnProperty.call(INSTALL_TABLE, server) ? INSTALL_TABLE[server] : undefined;
  // A configured command that points at another executable wins: installing the default server would not fix it.
  // Arguments alone ("gopls -remote=auto") keep the install hint, and a server without one still names the command.
  if (cmd && (cmd !== (DEFAULT_BIN[server] ?? server) || !entry)) {
    return `${cmd} not found in PATH`;
  }
  if (!entry) {
    return "";
  }
  if (entry.all) {
    return forPlatform(entry.all, platform, pm);
  }
  if (entry[platform]) {
    return entry[platform]!;
  }
  if (platform.startsWith("linux-") && entry.linux) {
    return entry.linux;
  }
  return entry.linux ?? entry.darwin ?? entry.windows ?? "";
}

// The programs whose entry in INSTALL_TABLE is one command that installs the server, run as it stands in a terminal.
// Everything else there is advice to read (brew, winget, "download … and put it in PATH") and gets no button.
const INSTALL_TOOLS = new Set(["go", "npm", "pnpm", "bun", "dotnet", "rustup", "nimble"]);

// Every server the table knows, for the test that says which of them get a button.
export const installableServers = () => Object.keys(INSTALL_TABLE);

// What the "Install" button runs: the program (to check it is there first) and the command. Only from the table in this
// file, never from settings or the network; null when the entry is advice, or settings.json runs another executable.
export function installCommand(server: string): { tool: string; cmd: string } | null {
  const entry = Object.prototype.hasOwnProperty.call(INSTALL_TABLE, server) ? INSTALL_TABLE[server] : undefined;
  const cmd = entry?.all && forPlatform(entry.all, currentPlatform(), settings().packageManager);
  // "env PATH=… pnpm": the program to look for is pnpm
  const tool = cmd?.startsWith("env ") ? "pnpm" : cmd?.split(/\s+/)[0];
  if (!cmd || !tool || !INSTALL_TOOLS.has(tool) || installHint(server) !== cmd) {
    return null;
  }
  return { tool, cmd };
}

const retryHooks = new Set<(ws: string, server: string) => void>();
export const onRetryServer = (f: (ws: string, server: string) => void) => void retryHooks.add(f);

// The server was installed: forget that it was missing and connect again. False when nothing waits for it.
export function retryServer(ws: string, server: string): boolean {
  const key = `${ws}:${server}`;
  const again = reconnects.get(key);
  if (!again) {
    return false;
  }
  missing.delete(key);
  // a stream that is still open (its close and the status event come on two channels) would be left running
  const old = sockets.get(key);
  if (old) {
    old.onclose = null;
    old.close();
  }
  again();
  retryHooks.forEach((f) => f(ws, server));
  return true;
}

// Why a file has no language features, for the status line.
export function noServer(ws: string, path: string | undefined): string {
  const server = path && serverFor(path)?.[1];
  if (!server) {
    return "No language server for this file type";
  }
  if (missing.has(`${ws}:${server}`)) {
    return `${server} is not installed: ${installHint(server)}`;
  }
  return `${server} is still starting`;
}
const sockets = new Map<string, WebSocket>();
const MAX_RETRIES = 5; // a missing server ends the stream at once; stop asking after this many tries in a row
const clients = new Map<string, LSPClient>();

// Keeps every file's diagnostics for the list and the status line; false lets serverDiagnostics underline them too.
export const diagnosticHandlers = (ws: string, server = "") => ({
  "textDocument/publishDiagnostics": (_c: LSPClient, p: Published) => {
    diagnosticsFor(ws).publish(p, server);
    return false;
  },
  // type 1 error, 2 warning, 3 info, 4 log (dropped, like the library does)
  "window/showMessage": (_c: LSPClient, p: { type: number; message: string }) => {
    const show = messages.get(ws);
    if (show && p.type <= 3) {
      show(`${server}: ${p.message}`, p.type === 1 ? "error" : p.type === 2 ? "warning" : "info");
    }
    return !!show;
  },
});

// Code actions as literals (title + edit), and server commands may send edits back (workspace/applyEdit).
export const CAPABILITIES = {
  workspace: {
    applyEdit: true,
    configuration: true,
    workspaceEdit: { documentChanges: true, resourceOperations: ["create", "rename", "delete"] },
  },
  textDocument: {
    inlayHint: {},
    semanticTokens: SEMANTIC_CAPABILITY,
    selectionRange: {},
    documentHighlight: {},
    completion: { completionItem: { resolveSupport: { properties: ["additionalTextEdits"] } } },
    rename: { prepareSupport: true },
    callHierarchy: {},
    codeAction: {
      dataSupport: true,
      resolveSupport: { properties: ["edit"] },
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: [
            "",
            "quickfix",
            "refactor",
            "refactor.extract",
            "refactor.inline",
            "refactor.rewrite",
            "source",
            "source.organizeImports",
          ],
        },
      },
    },
  },
};

// Servers that only answer textDocument/diagnostic (see pull.ts).
const PULL_SERVERS = new Set(["roslyn"]);

export function capabilitiesFor(server?: string): Record<string, unknown> {
  if (!server || !PULL_SERVERS.has(server)) {
    return CAPABILITIES;
  }
  return { ...CAPABILITIES, textDocument: { ...CAPABILITIES.textDocument, diagnostic: { dynamicRegistration: true } } };
}

// What languageServerExtensions() bundles, with our completion source in place of the library's (see completion.ts).
export const clientExtensions = (): ReturnType<typeof languageServerExtensions> => [
  lspCompletion,
  hoverTooltips({ hoverTime: 650 }),
  keymap.of([...formatKeymap, ...renameKeymap, ...jumpToDefinitionKeymap, ...findReferencesKeymap]),
  signatureHelp(),
  serverDiagnostics(),
];

// Hover, completion and signature help render server markdown as HTML. The server echoes the project's own
// doc comments, so a cloned repo could otherwise inject script into the app origin, where the workspace
// bindings live. Same restrictions as the Markdown preview.
export const sanitizeDocHTML = (html: string) =>
  DOMPurify.sanitize(html, { FORBID_ATTR: ["style"], FORBID_TAGS: ["style", "form"] });

type ClientConfig = NonNullable<ConstructorParameters<typeof LSPClient>[0]>;

// The client the app connects: one place for the transport options the tests must also exercise.
export function newLspClient(
  root: string,
  opts: Pick<ClientConfig, "workspace" | "notificationHandlers" | "initializationOptions">,
  server?: string,
): LSPClient {
  return new LSPClient({
    ...opts,
    rootUri: fileUri(root),
    extensions: [...clientExtensions(), { clientCapabilities: capabilitiesFor(server) }],
    sanitizeHTML: sanitizeDocHTML,
    // The default 3 s also bounds initialize, whose clock starts before Go has spawned the server: a cold
    // clangd (xcrun) or jdtls took longer, and the reply that came after the timeout was dropped.
    timeout: 30_000,
  });
}

// One client per (workspace, server), shared by every file it serves. more: notifications of that one server.
export function clientFor(
  ws: string,
  root: string,
  server: string,
  more: ClientConfig["notificationHandlers"] = {},
  initializationOptions?: unknown,
): LSPClient {
  const key = `${ws}:${server}`;
  let client = clients.get(key);
  if (client) {
    return client;
  }
  client = newLspClient(
    root,
    {
      workspace: (c) => new Files(c, ws, root),
      notificationHandlers: { ...diagnosticHandlers(ws, server), ...more },
      initializationOptions,
    },
    server,
  );
  backend.onLspStatus(ws, (s) => s.lang === server && s.state === "missing" && missing.add(key));
  clients.set(key, client);
  let failures = 0;
  const c = client;
  const connect = () => {
    const sock = backend.stream("lsp");
    sockets.set(key, sock);
    const raw = streamTransport(
      sock,
      { ws, lang: server },
      () => {
        c.disconnect();
        if (missing.has(key) || ++failures > MAX_RETRIES) {
          return;
        }
        setTimeout(connect, Math.min(30_000, 500 * 2 ** failures)); // backoff: 1 s, 2 s, 4 s ...
      },
      async (e) => (await hosts.get(ws)?.apply(e)) ?? false,
    );
    c.connect(PULL_SERVERS.has(server) ? withPullDiagnostics(raw) : raw);
    c.initializing.then(
      () => {
        failures = 0;
        c.notification("workspace/didChangeConfiguration", { settings: SERVER_SETTINGS });
      },
      () => sock.close(),
    ); // a failed initialize leaves the client dead: closing reconnects with the backoff above
  };
  reconnects.set(key, () => {
    failures = 0;
    // a stream that was still open does not report its end any more: reset the client like that would have
    c.disconnect();
    connect();
  });
  connect();
  return client;
}

// Told when a workspace's clients stop, by whoever keeps state of its own about a client.
const closeHooks = new Set<(ws: string) => void>();
export const onCloseLsp = (f: (ws: string) => void) => void closeHooks.add(f);

// Stops the workspace's clients for good: switching folders or closing it (Go stops the servers too).
export function closeLsp(ws: string) {
  closeHooks.forEach((f) => f(ws));
  for (const [key, client] of clients) {
    if (!key.startsWith(`${ws}:`)) {
      continue;
    }
    missing.add(key);
    reconnects.delete(key);
    client.disconnect();
    sockets.get(key)?.close();
    sockets.delete(key);
    clients.delete(key);
  }
  hosts.delete(ws);
  messages.delete(ws);
  dropDiagnostics(ws);
}

// The extension for one file, or none when its language has no server.
export function lspExtension(ws: string, root: string, path: string): Extension {
  const s = serverFor(path);
  if (!s) {
    return [];
  }
  const uri = path.startsWith("/") ? fileUri(path) : fileUri(root, path);
  return [clientFor(ws, root, s[1]).plugin(uri, s[0]), lspHoverExtension, inlayHints, semanticTokens, documentHighlight];
}

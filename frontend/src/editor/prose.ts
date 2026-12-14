// Prose spell and grammar checking via harper-ls on its own "lsp" stream, alongside the file's primary language server.
// Keeping it separate from @codemirror/lsp-client preserves LSPPlugin.get(view) (tinymist, marksman) and the lint store.
import { ChangeSet, type EditorState, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  hoverTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import type { Transport } from "@codemirror/lsp-client";
import { backend } from "../core/backend";
import { proseOn } from "../core/settings";
import { extOf } from "../lang/registry";
import { fileUri, streamTransport, toChanges, type Stream } from "./lsp";

// harper-ls supports "typst" as a full-document languageId alongside "markdown" and "plaintext" (harper-typst).
export const PROSE_TYPST = true;

const SERVER = "harper";
const CHANGE_DELAY = 300;
const ACTION_TIMEOUT = 1500;
const ACTION_LIMIT = 8;

export function proseLanguage(path: string): string | null {
  if (path.includes("://")) {
    return null;
  }
  const ext = extOf(path);
  if (ext === "md") {
    return "markdown";
  }
  if (ext === "txt") {
    return "plaintext";
  }
  if (PROSE_TYPST && ext === "typ") {
    return "typst";
  }
  return null;
}

export interface ProseRange {
  start: { line: number; character: number };
  end: { line: number; character: number };
}

export interface ProseDiagnostic {
  range: ProseRange;
  severity?: number;
  code?: string | number;
  source?: string;
  message: string;
  data?: unknown;
}

export interface ProsePublished {
  uri: string;
  diagnostics: ProseDiagnostic[];
}

export interface ProseAction {
  title: string;
  changes: { from: number; to: number; insert: string }[];
}

interface RawTextEdit {
  range: ProseRange;
  newText: string;
}

function isRawTextEdit(v: unknown): v is RawTextEdit {
  if (!v || typeof v !== "object") {
    return false;
  }
  const e = v as Partial<RawTextEdit>;
  const r = e.range;
  return (
    typeof e.newText === "string" &&
    !!r &&
    typeof r.start?.line === "number" &&
    typeof r.start?.character === "number" &&
    typeof r.end?.line === "number" &&
    typeof r.end?.character === "number" &&
    r.start.line >= 0 &&
    r.start.character >= 0 &&
    r.end.line >= 0 &&
    r.end.character >= 0
  );
}

function validChanges(
  changes: { from: number; to: number; insert: string }[],
): { from: number; to: number; insert: string }[] | null {
  if (!changes.length) {
    return null;
  }
  for (const c of changes) {
    if (c.from > c.to) {
      return null;
    }
  }
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].from < sorted[i - 1].to) {
      return null;
    }
  }
  return sorted;
}

// Converts a textDocument/codeAction reply into up to 8 local replacement actions for `uri`; command-only and foreign-URI edits drop out.
export function proseActions(raw: unknown, uri: string, doc: Text): ProseAction[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: ProseAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const { title, edit } = item as { title?: unknown; edit?: unknown };
    if (typeof title !== "string" || !edit || typeof edit !== "object") {
      continue;
    }
    const wsEdit = edit as {
      changes?: Record<string, unknown>;
      documentChanges?: unknown[];
    };
    const edits: RawTextEdit[] = [];
    let malformed = false;
    if (wsEdit.changes && typeof wsEdit.changes === "object" && Array.isArray(wsEdit.changes[uri])) {
      for (const e of wsEdit.changes[uri] as unknown[]) {
        if (!isRawTextEdit(e)) {
          malformed = true;
          break;
        }
        edits.push(e);
      }
    } else if (Array.isArray(wsEdit.documentChanges)) {
      for (const dc of wsEdit.documentChanges) {
        if (!dc || typeof dc !== "object") {
          continue;
        }
        const entry = dc as { textDocument?: { uri?: unknown }; edits?: unknown };
        if (entry.textDocument?.uri === uri) {
          if (!Array.isArray(entry.edits)) {
            malformed = true;
            break;
          }
          for (const e of entry.edits) {
            if (!isRawTextEdit(e)) {
              malformed = true;
              break;
            }
            edits.push(e);
          }
          if (malformed) {
            break;
          }
        }
      }
    }
    if (malformed || !edits.length) {
      continue;
    }
    const checked = validChanges(toChanges(doc, edits));
    if (!checked) {
      continue;
    }
    out.push({ title, changes: checked });
    if (out.length >= ACTION_LIMIT) {
      break;
    }
  }
  return out;
}

const textOf = (d: { text: string | (() => string) }) => (typeof d.text === "function" ? d.text() : d.text);

interface DocEntry {
  languageId: string;
  version: number;
  // a function while the text is only wanted when the debounce fires: typing does not copy the document per key
  text: string | (() => string);
  opened: boolean;
  timer?: ReturnType<typeof setTimeout>;
  onSent?: () => void;
}

// shortcut: full-document sync and no restart logic; upgrade when a long document makes didChange slow
export class ProseClient {
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private docs = new Map<string, DocEntry>();
  private listeners = new Set<(p: ProsePublished) => void>();
  private ready = false;
  private closed = false;
  get isClosed() {
    return this.closed;
  }
  readonly initialized: Promise<boolean>;

  private onMessage = (raw: string) => {
    let msg: {
      id?: number;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: { message?: string };
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const waiter = this.pending.get(msg.id);
      if (!waiter) {
        return;
      }
      this.pending.delete(msg.id);
      if (msg.error) {
        waiter.reject(new Error(msg.error.message || "prose lsp error"));
      } else {
        waiter.resolve(msg.result);
      }
      return;
    }
    if (msg.id !== undefined && msg.method !== undefined) {
      this.sendRaw({ jsonrpc: "2.0", id: msg.id, result: null });
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
      const p = msg.params as ProsePublished;
      this.listeners.forEach((fn) => fn(p));
    }
  };

  constructor(
    private transport: Transport,
    rootUri: string,
    onDiagnostics?: (p: ProsePublished) => void,
  ) {
    if (onDiagnostics) {
      this.listeners.add(onDiagnostics);
    }
    this.transport.subscribe(this.onMessage);
    this.initialized = this.sendRequest("initialize", {
      processId: null,
      rootUri,
      capabilities: {
        textDocument: {
          publishDiagnostics: {},
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["", "quickfix"] } } },
        },
      },
    }).then(
      () => {
        if (this.closed) {
          return false;
        }
        this.notify("initialized", {});
        this.ready = true;
        for (const [uri, d] of this.docs) {
          if (!d.opened) {
            d.opened = true;
            this.notify("textDocument/didOpen", {
              textDocument: { uri, languageId: d.languageId, version: d.version, text: textOf(d) },
            });
            d.onSent?.();
          }
        }
        return true;
      },
      () => {
        this.disconnect();
        return false;
      },
    );
  }

  onPublish(fn: (p: ProsePublished) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  open(uri: string, languageId: string, text: string, onSent?: () => void) {
    if (this.closed || this.docs.has(uri)) {
      return;
    }
    const entry: DocEntry = { languageId, version: 1, text, opened: false, onSent };
    this.docs.set(uri, entry);
    if (this.ready) {
      entry.opened = true;
      this.notify("textDocument/didOpen", {
        textDocument: { uri, languageId, version: 1, text },
      });
      entry.onSent?.();
    }
  }

  change(uri: string, text: string | (() => string), onSent?: () => void) {
    const entry = this.docs.get(uri);
    if (!entry || this.closed) {
      return;
    }
    entry.text = text;
    entry.version++;
    if (onSent) {
      entry.onSent = onSent;
    }
    if (!entry.opened) {
      return;
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (!this.closed && this.ready && entry.opened) {
        this.notify("textDocument/didChange", {
          textDocument: { uri, version: entry.version },
          contentChanges: [{ text: textOf(entry) }],
        });
        entry.onSent?.();
      }
    }, CHANGE_DELAY);
  }

  close(uri: string) {
    const entry = this.docs.get(uri);
    if (!entry) {
      return;
    }
    clearTimeout(entry.timer);
    this.docs.delete(uri);
    if (!this.closed && this.ready && entry.opened) {
      this.notify("textDocument/didClose", { textDocument: { uri } });
    }
  }

  async request<R>(method: string, params: unknown): Promise<R> {
    if (this.closed) {
      throw new Error("prose stream closed");
    }
    if (!this.ready && !(await this.initialized)) {
      throw new Error("prose stream closed");
    }
    return this.sendRequest(method, params) as Promise<R>;
  }

  disconnect() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.ready = false;
    this.transport.unsubscribe(this.onMessage);
    for (const d of this.docs.values()) {
      clearTimeout(d.timer);
    }
    this.docs.clear();
    for (const waiter of this.pending.values()) {
      waiter.reject(new Error("prose stream closed"));
    }
    this.pending.clear();
    this.listeners.clear();
  }

  private sendRequest(method: string, params: unknown): Promise<unknown> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (!this.sendRaw({ jsonrpc: "2.0", id, method, params })) {
        this.pending.delete(id);
        reject(new Error("prose stream closed"));
      }
    });
  }

  private notify(method: string, params: unknown) {
    this.sendRaw({ jsonrpc: "2.0", method, params });
  }

  private sendRaw(msg: object): boolean {
    if (this.closed) {
      return false;
    }
    try {
      this.transport.send(JSON.stringify(msg));
      return true;
    } catch {
      this.disconnect();
      return false;
    }
  }
}

interface SharedFile {
  views: Set<EditorView>;
  sentDoc: Text;
  currentDoc: Text;
  unsynced: ChangeSet;
  diagnostics: ProseDiagnostic[];
  published: boolean;
}

interface ClientHub {
  files: Map<string, SharedFile>;
}

const hubs = new WeakMap<ProseClient, ClientHub>();
const mounting = new WeakSet<EditorView>();

function hubFor(client: ProseClient): ClientHub {
  let hub = hubs.get(client);
  if (hub) {
    return hub;
  }
  const files = new Map<string, SharedFile>();
  client.onPublish((p) => {
    const file = files.get(p.uri);
    if (!file) {
      return;
    }
    file.diagnostics = p.diagnostics;
    file.published = true;
    const decos = buildDecorations(file.sentDoc, file.unsynced, p.diagnostics);
    for (const v of file.views) {
      if (mounting.has(v)) {
        queueMicrotask(() => {
          if (file.views.has(v)) {
            v.dispatch({ effects: setProse.of({ decos, ready: true }) });
          }
        });
      } else {
        v.dispatch({ effects: setProse.of({ decos, ready: true }) });
      }
    }
  });
  hub = { files };
  hubs.set(client, hub);
  return hub;
}

function buildDecorations(sentDoc: Text, unsynced: ChangeSet, diagnostics: ProseDiagnostic[]): DecorationSet {
  const ranges = diagnostics.flatMap((d) => {
    if (d.range.start.line < 0 || d.range.end.line < 0 || d.range.start.character < 0 || d.range.end.character < 0) {
      return [];
    }
    const [change] = toChanges(sentDoc, [{ range: d.range, newText: "" }]);
    if (!change) {
      return [];
    }
    const from = unsynced.mapPos(change.from, 1);
    const to = unsynced.mapPos(change.to, -1);
    if (from >= to) {
      return [];
    }
    return [Decoration.mark({ class: "cm-prose", attributes: { title: d.message }, diag: d }).range(from, to)];
  });
  return Decoration.set(ranges, true);
}

interface ProseState {
  decos: DecorationSet;
  ready: boolean;
}

const setProse = StateEffect.define<ProseState>();

const proseField = StateField.define<ProseState>({
  create: () => ({ decos: Decoration.none, ready: false }),
  update(state, tr) {
    for (const e of tr.effects) {
      if (e.is(setProse)) {
        return e.value;
      }
    }
    if (!tr.docChanged || !state.decos.size) {
      return state;
    }
    const mapped: ReturnType<Decoration["range"]>[] = [];
    state.decos.between(0, tr.startState.doc.length, (from, to, value) => {
      const nextFrom = tr.changes.mapPos(from, 1);
      const nextTo = tr.changes.mapPos(to, -1);
      if (nextFrom < nextTo) {
        mapped.push(value.range(nextFrom, nextTo));
      }
    });
    return { decos: Decoration.set(mapped, true), ready: state.ready };
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.decos),
});

// Number of active prose marks once harper-ls has reported on this file; null while still starting up or inactive.
export function proseCount(state: EditorState): number | null {
  const field = state.field(proseField, false);
  if (!field || !field.ready) {
    return null;
  }
  return field.decos.size;
}

const clients = new Map<string, ProseClient>();
const sockets = new Map<string, Stream>();
const missing = new Set<string>(); // ws ids whose harper-ls binary isn't installed: don't retry
const statusWatched = new Map<string, () => void>();

function proseClientFor(ws: string, root: string): ProseClient | null {
  if (missing.has(ws)) {
    return null;
  }
  let client = clients.get(ws);
  if (client && !client.isClosed) {
    return client;
  }
  if (!statusWatched.has(ws)) {
    const unsub = backend.onLspStatus(ws, (s) => {
      if (s.lang === SERVER && s.state === "missing") {
        missing.add(ws);
        clients.get(ws)?.disconnect();
        clients.delete(ws);
        sockets.get(ws)?.close();
        sockets.delete(ws);
      }
    });
    statusWatched.set(ws, unsub);
  }
  const sock = backend.stream("lsp");
  sockets.set(ws, sock);
  const transport = streamTransport(sock, { ws, lang: SERVER }, () => {
    // a later client for the same workspace must survive the old socket's late close
    if (clients.get(ws) === client) {
      clients.delete(ws);
    }
    if (sockets.get(ws) === sock) {
      sockets.delete(ws);
    }
    client?.disconnect();
  });
  client = new ProseClient(transport, fileUri(root));
  clients.set(ws, client);
  return client;
}

export function closeProse(ws: string) {
  clients.get(ws)?.disconnect();
  clients.delete(ws);
  sockets.get(ws)?.close();
  sockets.delete(ws);
  missing.delete(ws);
  statusWatched.get(ws)?.();
  statusWatched.delete(ws);
}

const theme = EditorView.baseTheme({
  ".cm-prose": {
    textDecoration: "underline wavy var(--warning)",
    textUnderlineOffset: "4px",
  },
  ".cm-prose-hover": {
    padding: "8px 12px",
    maxWidth: "32em",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  ".cm-prose-msg": {
    color: "var(--fg-1)",
  },
  ".cm-prose-actions": {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  ".cm-prose-action": {
    appearance: "none",
    background: "var(--bg-2)",
    color: "var(--fg-1)",
    border: "none",
    borderRadius: "2px",
    padding: "3px 8px",
    textAlign: "left",
    fontFamily: "var(--font-ui)",
    fontSize: "12px",
    cursor: "pointer",
  },
});

function requestWithTimeout<R>(p: Promise<R>, ms: number): Promise<R | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function proseHover(uri: string, getClient: () => ProseClient | null): Extension {
  return hoverTooltip(
    async (view, pos, side): Promise<Tooltip | null> => {
      const field = view.state.field(proseField, false);
      if (!field || !field.decos.size) {
        return null;
      }
      let hit: { from: number; to: number; diag: ProseDiagnostic } | null = null;
      field.decos.between(pos, pos, (from, to, value) => {
        if (hit) {
          return;
        }
        if ((pos === from && side < 0) || (pos === to && side > 0)) {
          return;
        }
        const diag = (value.spec as { diag?: ProseDiagnostic }).diag;
        if (diag) {
          hit = { from, to, diag };
        }
      });
      if (!hit) {
        return null;
      }
      const found: { from: number; to: number; diag: ProseDiagnostic } = hit;
      const client = getClient();
      const file = client ? hubFor(client).files.get(uri) : undefined;
      const targetDoc = view.state.doc;
      let actions: ProseAction[] = [];
      if (!view.state.readOnly && client && file) {
        const sentDoc = file.sentDoc;
        const unsynced = file.unsynced;
        const raw = await requestWithTimeout(
          client.request("textDocument/codeAction", {
            textDocument: { uri },
            range: found.diag.range,
            context: { diagnostics: [found.diag] },
          }),
          ACTION_TIMEOUT,
        );
        if (raw && !view.state.readOnly && view.state.doc === targetDoc) {
          actions = proseActions(raw, uri, sentDoc).flatMap((a) => {
            const mapped = validChanges(
              a.changes.map((c) => ({
                from: unsynced.mapPos(c.from, 1),
                to: unsynced.mapPos(c.to, -1),
                insert: c.insert,
              })),
            );
            return mapped ? [{ title: a.title, changes: mapped }] : [];
          });
        }
      }
      return {
        pos: found.from,
        end: found.to,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className = "cm-prose-hover";
          const msg = document.createElement("div");
          msg.className = "cm-prose-msg";
          msg.textContent = found.diag.message;
          dom.append(msg);
          if (actions.length) {
            const list = document.createElement("div");
            list.className = "cm-prose-actions";
            for (const act of actions) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "cm-prose-action";
              btn.textContent = act.title;
              btn.addEventListener("mousedown", (e) => e.preventDefault());
              btn.addEventListener("click", (e) => {
                e.preventDefault();
                if (view.state.readOnly || view.state.doc !== targetDoc) {
                  return;
                }
                view.dispatch({ changes: act.changes, userEvent: "input.complete" });
                view.focus();
              });
              list.append(btn);
            }
            dom.append(list);
          }
          return { dom };
        },
      };
    },
    { hideOnChange: true },
  );
}

export function proseCheck(ws: string, root: string, path: string, injected?: ProseClient): Extension {
  const languageId = proseLanguage(path);
  if (!languageId || !proseOn()) {
    return [];
  }
  const lang: string = languageId;
  const uri = path.startsWith("/") ? fileUri(path) : fileUri(root, path);
  let activeClient: ProseClient | null = injected ?? null;
  const plugin = ViewPlugin.fromClass(
    class {
      private client: ProseClient | null;
      private gone = false;

      constructor(readonly view: EditorView) {
        this.client = injected ?? proseClientFor(ws, root);
        activeClient = this.client;
        if (!this.client) {
          return;
        }
        const hub = hubFor(this.client);
        let file = hub.files.get(uri);
        if (!file) {
          const doc = view.state.doc;
          file = {
            views: new Set([view]),
            sentDoc: doc,
            currentDoc: doc,
            unsynced: ChangeSet.empty(doc.length),
            diagnostics: [],
            published: false,
          };
          hub.files.set(uri, file);
          const f = file;
          mounting.add(view);
          try {
            this.client.open(uri, lang, doc.toString(), () => {
              f.sentDoc = f.currentDoc;
              f.unsynced = ChangeSet.empty(f.sentDoc.length);
            });
          } finally {
            mounting.delete(view);
          }
        } else {
          file.views.add(view);
          if (file.published) {
            const decos = buildDecorations(file.sentDoc, file.unsynced, file.diagnostics);
            queueMicrotask(() => {
              if (!this.gone) {
                view.dispatch({ effects: setProse.of({ decos, ready: true }) });
              }
            });
          }
        }
      }

      update(u: ViewUpdate) {
        if (!u.docChanged || !this.client) {
          return;
        }
        const file = hubFor(this.client).files.get(uri);
        if (!file || u.state.doc.eq(file.currentDoc)) {
          return;
        }
        file.unsynced = file.unsynced.compose(u.changes);
        file.currentDoc = u.state.doc;
        // the doc is immutable: the text is built when the debounce fires, from this snapshot
        const snapshot = u.state.doc;
        this.client.change(
          uri,
          () => snapshot.toString(),
          () => {
            file.sentDoc = file.currentDoc;
            file.unsynced = ChangeSet.empty(file.sentDoc.length);
          },
        );
      }

      destroy() {
        this.gone = true;
        if (!this.client) {
          return;
        }
        const hub = hubFor(this.client);
        const file = hub.files.get(uri);
        if (!file) {
          return;
        }
        file.views.delete(this.view);
        if (!file.views.size) {
          hub.files.delete(uri);
          this.client.close(uri);
        }
      }
    },
  );
  return [proseField, plugin, proseHover(uri, () => activeClient), theme];
}

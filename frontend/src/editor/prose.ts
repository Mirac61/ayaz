// Prose spell and grammar checking via harper-ls on its own "lsp" stream, alongside the file's primary language server.
// Keeping it separate from @codemirror/lsp-client preserves LSPPlugin.get(view) (tinymist, marksman) and the lint store.
import { ChangeSet, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Transport } from "@codemirror/lsp-client";
import { backend } from "../core/backend";
import { settings } from "../core/settings";
import { extOf } from "../lang/registry";
import { fileUri, streamTransport, toChanges, type Stream } from "./lsp";

// harper-ls supports "typst" as a full-document languageId alongside "markdown" and "plaintext" (harper-typst).
export const PROSE_TYPST = true;

const SERVER = "harper";
const CHANGE_DELAY = 300;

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

interface DocEntry {
  languageId: string;
  version: number;
  text: string;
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
      capabilities: { textDocument: { publishDiagnostics: {} } },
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
              textDocument: { uri, languageId: d.languageId, version: d.version, text: d.text },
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

  change(uri: string, text: string, onSent?: () => void) {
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
          contentChanges: [{ text: entry.text }],
        });
        entry.onSent?.();
      }
    }, CHANGE_DELAY);
  }

  flush(uri: string) {
    const entry = this.docs.get(uri);
    if (!entry || entry.timer === undefined) {
      return;
    }
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (!this.closed && this.ready && entry.opened) {
      this.notify("textDocument/didChange", {
        textDocument: { uri, version: entry.version },
        contentChanges: [{ text: entry.text }],
      });
      entry.onSent?.();
    }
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
    const decos = buildDecorations(file.sentDoc, file.unsynced, p.diagnostics);
    for (const v of file.views) {
      if (mounting.has(v)) {
        queueMicrotask(() => {
          if (file.views.has(v)) {
            v.dispatch({ effects: setProse.of(decos) });
          }
        });
      } else {
        v.dispatch({ effects: setProse.of(decos) });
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

const setProse = StateEffect.define<DecorationSet>();

const proseField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    for (const e of tr.effects) {
      if (e.is(setProse)) {
        return e.value;
      }
    }
    if (!tr.docChanged || !decos.size) {
      return decos;
    }
    const mapped: ReturnType<Decoration["range"]>[] = [];
    decos.between(0, tr.startState.doc.length, (from, to, value) => {
      const nextFrom = tr.changes.mapPos(from, 1);
      const nextTo = tr.changes.mapPos(to, -1);
      if (nextFrom < nextTo) {
        mapped.push(value.range(nextFrom, nextTo));
      }
    });
    return Decoration.set(mapped, true);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const clients = new Map<string, ProseClient>();
const sockets = new Map<string, Stream>();
const missing = new Set<string>(); // ws ids whose harper-ls binary isn't installed: don't retry
const statusWatched = new Set<string>();

function proseClientFor(ws: string, root: string): ProseClient | null {
  if (missing.has(ws)) {
    return null;
  }
  let client = clients.get(ws);
  if (client) {
    return client;
  }
  if (!statusWatched.has(ws)) {
    statusWatched.add(ws);
    backend.onLspStatus(ws, (s) => {
      if (s.lang === SERVER && s.state === "missing") {
        missing.add(ws);
        clients.get(ws)?.disconnect();
        clients.delete(ws);
        sockets.delete(ws);
      }
    });
  }
  const sock = backend.stream("lsp");
  sockets.set(ws, sock);
  const transport = streamTransport(sock, { ws, lang: SERVER }, () => {
    client?.disconnect();
    clients.delete(ws);
    sockets.delete(ws);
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
  statusWatched.delete(ws);
}

const theme = EditorView.baseTheme({
  ".cm-prose": {
    textDecoration: "underline wavy var(--warning, #ff9e3b)",
    textUnderlineOffset: "4px",
  },
});

export function proseCheck(ws: string, root: string, path: string, injected?: ProseClient): Extension {
  const languageId = proseLanguage(path);
  if (!languageId || !settings().prose) {
    return [];
  }
  const lang: string = languageId;
  const uri = path.startsWith("/") ? fileUri(path) : fileUri(root, path);
  const plugin = ViewPlugin.fromClass(
    class {
      private client: ProseClient | null;
      private gone = false;

      constructor(readonly view: EditorView) {
        this.client = injected ?? proseClientFor(ws, root);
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
          if (file.diagnostics.length) {
            const decos = buildDecorations(file.sentDoc, file.unsynced, file.diagnostics);
            queueMicrotask(() => {
              if (!this.gone) {
                view.dispatch({ effects: setProse.of(decos) });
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
        this.client.change(uri, u.state.doc.toString(), () => {
          file.sentDoc = file.currentDoc;
          file.unsynced = ChangeSet.empty(file.sentDoc.length);
        });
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
  return [proseField, plugin, theme];
}

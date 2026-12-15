// GitHub Copilot as a ghost provider: copilot-language-server over the LSP stream (app/lsp.go starts it as "copilot").
// It gets no view plugin: gopls and friends own LSPPlugin on the editor, so this keeps its own client and syncs the
// text itself, in full, right before it asks (asking happens after a pause, never per keystroke).
import type { Extension, Text } from "@codemirror/state";
import type { LSPClient } from "@codemirror/lsp-client";
import { backend } from "../core/backend";
import { settings } from "../core/settings";
import { serverFor } from "../lang/registry";
import { extOf } from "../lang/ext";
import { ghostSource, type GhostProvider } from "./ghost";
import { clientFor, fileUri, onCloseLsp, onRetryServer } from "./lsp";

export type CopilotState = "unknown" | "not-installed" | "signed-out" | "signed-in";
export interface CopilotInfo {
  state: CopilotState;
  code?: string; // the device code while a sign-in waits for the browser
}

// The part of an LSPClient used here, so a test can stand in for the server.
export interface Rpc {
  initializing: Promise<unknown>;
  request<R>(method: string, params: unknown): Promise<R>;
  notification(method: string, params: unknown): void;
  cancelRequest(params: unknown): void; // the library finds the request by the params object it was given
}

interface Pos {
  line: number;
  character: number;
}
export interface InlineItem {
  insertText: string;
  range?: { start: Pos; end: Pos };
  command?: { command: string; arguments?: unknown[] };
}

const offsetOf = (doc: Text, p: Pos) => (p.line >= 0 && p.line < doc.lines ? doc.line(p.line + 1).from + p.character : -1);

// What of the item can be shown behind the cursor: the part of insertText after what is typed already, and before
// what stands behind the cursor already. null when the item replaces anything else than that (we only insert at pos).
// typed: how much of insertText the document has before pos.
export function fit(doc: Text, pos: number, item: InlineItem): { text: string; typed: number } | null {
  let text = item.insertText.replace(/\r\n?/g, "\n");
  let typed = 0;
  if (item.range) {
    const from = offsetOf(doc, item.range.start);
    const to = offsetOf(doc, item.range.end);
    // to < pos: applying the item would drop the document text between its end and the cursor.
    if (from < 0 || to < from || to > doc.length || from > pos || to < pos) {
      return null;
    }
    const before = doc.sliceString(from, pos);
    if (!text.startsWith(before)) {
      return null;
    }
    typed = before.length;
    text = text.slice(typed);
    if (to > pos) {
      const after = doc.sliceString(pos, to);
      if (!text.endsWith(after)) {
        return null;
      }
      text = text.slice(0, text.length - after.length);
    }
  }
  return text ? { text, typed } : null;
}

// Files that never go to GitHub: secrets by name or folder, and anything outside the workspace.
const SECRET_NAME =
  /^(\.env.*|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.netrc|\.pgpass|credentials(\..*)?|\.git-credentials|\.pypirc|.*\.tfvars|secrets?(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks|kdbx))$/i;
const SECRET_DIR = /(^|\/)\.(ssh|aws|gnupg)\//;

export function isPrivate(root: string, path: string): boolean {
  const base = root.replace(/\/$/, "");
  const abs = path.startsWith("/");
  if (abs && !path.startsWith(base + "/")) {
    return true;
  }
  // The full path, not just the part inside the workspace: the root itself may sit in a protected folder.
  const full = abs ? path : `${base}/${path}`;
  return SECRET_NAME.test(full.split("/").pop() ?? "") || SECRET_DIR.test(full);
}

const aborted = () => new DOMException("aborted", "AbortError");

// The promise, or a rejection as soon as the signal aborts.
function until<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(aborted());
  }
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(aborted()), { once: true });
    p.then(resolve, reject);
  });
}

const SIGN_IN_WAIT_MS = 10 * 60_000; // a device code lives 15 minutes; after ten without an answer the lock lets go

interface Synced {
  doc: Text;
  version: number;
  session: unknown; // the initialize it was sent after: a restarted server knows nothing of it
}

interface Shown {
  item: InlineItem;
  typed: number;
  taken: number;
}

interface Wake {
  done(): void;
  fail(e: Error): void;
}

export class Copilot {
  info: CopilotInfo = { state: "unknown" };
  private listeners = new Set<() => void>();
  private synced = new WeakMap<object, Map<string, Synced>>();
  private waiting: Wake | null = null;
  private outFail: ((e: Error) => void) | null = null; // a running signOut, failed by missing() and reset()

  constructor(private connect: (ws: string, root: string) => Rpc) {}

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  getInfo = () => this.info;
  private set(next: CopilotInfo) {
    this.info = next;
    this.listeners.forEach((f) => f());
  }

  missing() {
    const e = new Error("Copilot is not installed");
    this.waiting?.fail(e);
    this.outFail?.(e);
    this.set({ state: "not-installed" });
  }

  // didChangeStatus: Normal is signed in, Error is "not signed in or not allowed"; Warning and Inactive say nothing about that.
  status(p: { kind?: string }) {
    if (p.kind === "Normal") {
      this.set({ state: "signed-in" });
      this.waiting?.done();
    } else if (p.kind === "Error" && !this.waiting) {
      this.set({ state: "signed-out" });
    }
  }

  // The server was installed and the client connects again: forget "not installed" (a missing server says so again).
  installed() {
    if (this.info.state === "not-installed") {
      this.set({ state: "unknown" });
    }
  }

  // Back to the start: the workspace closed, so the server and what it knew are gone.
  reset() {
    const e = new Error("Copilot sign-in stopped");
    this.waiting?.fail(e);
    this.outFail?.(e);
    this.waiting = null;
    this.set({ state: "unknown" });
  }

  get signingIn() {
    return this.waiting !== null;
  }

  // The device flow: the code goes to showCode, the caller opens the page, and the status turns Normal when the
  // user is through. Only one at a time. The request that finishes the flow is not awaited: it answers when the browser
  // part is over, which may be later than the client's own timeout.
  async signIn(ws: string, root: string, showCode: (code: string, url: string) => void): Promise<void> {
    if (this.info.state === "not-installed") {
      throw new Error("Copilot is not installed");
    }
    if (this.waiting) {
      throw new Error("Copilot sign-in is already running");
    }
    const rpc = this.connect(ws, root);
    let wake!: Wake;
    const finished = new Promise<void>((done, fail) => (wake = { done, fail }));
    finished.catch(() => {}); // a failure after we left (reset, timeout) has nobody to tell
    const timer = setTimeout(() => wake.fail(new Error("Copilot sign-in timed out")), SIGN_IN_WAIT_MS);
    const mine: Wake = {
      done: () => {
        clearTimeout(timer);
        wake.done();
      },
      fail: (e) => {
        clearTimeout(timer);
        wake.fail(e);
      },
    };
    this.waiting = mine;
    try {
      // Everything waits against finished: a server that never answers (missing, reset, timeout) must not keep the lock.
      const r = await Promise.race([
        rpc.initializing.then(() =>
          rpc.request<{
            status?: string;
            userCode?: string;
            verificationUri?: string;
            command?: { command: string; arguments?: unknown[] };
          }>("signIn", {}),
        ),
        finished.then(() => null),
      ]);
      if (!r) {
        return; // finished by status Normal before the code came
      }
      if (r.status === "AlreadySignedIn") {
        return void this.set({ state: "signed-in" });
      }
      if (!r.userCode || !r.command) {
        throw new Error("Copilot sign-in: unexpected answer from the server");
      }
      this.set({ state: "signed-out", code: r.userCode });
      showCode(r.userCode, r.verificationUri ?? "https://github.com/login/device");
      rpc
        .request("workspace/executeCommand", { command: r.command.command, arguments: r.command.arguments ?? [] })
        .catch(() => {});
      await finished;
    } finally {
      clearTimeout(timer);
      if (this.waiting === mine) {
        this.waiting = null;
      }
      this.set({ ...this.info, code: undefined });
    }
  }

  async signOut(ws: string, root: string): Promise<void> {
    if (this.info.state === "not-installed") {
      throw new Error("Copilot is not installed");
    }
    const rpc = this.connect(ws, root);
    // The same race as signIn: a missing server or a closed workspace fails at once, not at the request timeout.
    const stopped = new Promise<never>((_, fail) => (this.outFail = fail));
    stopped.catch(() => {}); // a failure after we left has nobody to tell
    try {
      await Promise.race([rpc.initializing.then(() => rpc.request("signOut", {})), stopped]);
      this.set({ state: "signed-out" });
    } finally {
      this.outFail = null;
    }
  }

  // The provider for one file. Signed out or not installed: no request at all.
  provider(ws: string, root: string, path: string): GhostProvider {
    const uri = path.startsWith("/") ? fileUri(path) : fileUri(root, path);
    const languageId = serverFor(path)?.[0] ?? (extOf(path) || "plaintext");
    let shown: Shown | null = null;
    const hidden = isPrivate(root, path);
    return {
      suggest: async (doc, pos, signal) => {
        if (hidden || this.info.state === "not-installed" || this.info.state === "signed-out") {
          return null;
        }
        const rpc = this.connect(ws, root);
        await until(rpc.initializing, signal);
        const version = this.sync(rpc, uri, languageId, doc);
        const line = doc.lineAt(pos);
        const params = {
          textDocument: { uri, version },
          position: { line: line.number - 1, character: pos - line.from },
          context: { triggerKind: 2 },
          formattingOptions: { tabSize: settings().tabWidth, insertSpaces: !settings().tabs },
        };
        const req = rpc.request<{ items?: InlineItem[] } | null>("textDocument/inlineCompletion", params);
        // An overtaken suggestion must not run on server-side: tell the server to cancel it ($/cancelRequest).
        if (signal.aborted) {
          rpc.cancelRequest(params);
        } else {
          signal.addEventListener("abort", () => rpc.cancelRequest(params), { once: true });
        }
        const res = await until(req, signal);
        for (const item of res?.items ?? []) {
          const f = fit(doc, pos, item);
          if (f) {
            shown = { item, typed: f.typed, taken: 0 };
            return f.text;
          }
        }
        return null;
      },
      // Telemetry the server asks for: the item's command when all of it was taken, else how much of it was.
      accepted: (taken, whole) => {
        if (!shown) {
          return;
        }
        const { item } = shown;
        shown.taken += taken.length;
        const rpc = this.connect(ws, root);
        if (whole && item.command) {
          rpc
            .request("workspace/executeCommand", { command: item.command.command, arguments: item.command.arguments ?? [] })
            .catch(() => {});
        } else if (!whole) {
          rpc.notification("textDocument/didPartiallyAcceptCompletion", { item, acceptedLength: shown.typed + shown.taken });
        }
      },
    };
  }

  // didOpen the first time, a full-text didChange when the text moved; returns the version the server now holds.
  // shortcut: whole text per change and no didClose, fine for a pause-triggered request; send ranges when files get huge.
  private sync(rpc: Rpc, uri: string, languageId: string, doc: Text): number {
    let files = this.synced.get(rpc);
    if (!files) {
      files = new Map();
      this.synced.set(rpc, files);
    }
    const known = files.get(uri);
    const session = rpc.initializing;
    if (!known || known.session !== session) {
      rpc.notification("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text: doc.toString() } });
      files.set(uri, { doc, version: 1, session });
      return 1;
    }
    if (!known.doc.eq(doc)) {
      known.version++;
      known.doc = doc;
      rpc.notification("textDocument/didChange", {
        textDocument: { uri, version: known.version },
        contentChanges: [{ text: doc.toString() }],
      });
    }
    return known.version;
  }
}

const watched = new Map<string, () => void>(); // ws -> unsubscribe, so a reopen does not stack listeners

export const copilot: Copilot = new Copilot((ws, root) => {
  if (!watched.has(ws)) {
    watched.set(
      ws,
      backend.onLspStatus(ws, (s) => s.lang === "copilot" && s.state === "missing" && copilot.missing()),
    );
  }
  return clientFor(
    ws,
    root,
    "copilot",
    { didChangeStatus: (_c: LSPClient, p: { kind?: string }) => (copilot.status(p), true) },
    { editorInfo: { name: "Ayaz", version: "0" }, editorPluginInfo: { name: "Ayaz ghost completion", version: "0" } },
  ) as unknown as Rpc;
});

onRetryServer((_ws, server) => server === "copilot" && copilot.installed());

onCloseLsp((ws) => {
  watched.get(ws)?.();
  watched.delete(ws);
  copilot.reset();
});

// The editor's ghost source: Copilot while settings.json asks for it.
export function copilotGhost(ws: string, root: string, path: string): Extension {
  const p = copilot.provider(ws, root, path);
  return ghostSource.of(() => (settings().ghost.provider === "copilot" ? p : null));
}

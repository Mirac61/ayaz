import type { Transport } from "@codemirror/lsp-client";

// Roslyn answers textDocument/diagnostic only and never pushes. This wrapper pulls after changes and hands the
// result to lsp-client as a normal publishDiagnostics, so the error list and underlines stay unchanged.
// auto: for a server that may or may not be one of these (TypeScript 7 is, typescript-language-server isn't),
// pull only once its initialize reply announces diagnosticProvider.
// shortcut: always a full pull, no previousResultId; upgrade if big files make it slow
export function withPullDiagnostics(t: Transport, delay = 300, auto = false): Transport {
  let pulls = !auto;
  let initialized = false;
  const handlers = new Set<(m: string) => void>();
  const open = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const pending = new Map<string, string>();
  let n = 0;

  const pull = (uri: string) => {
    const id = `pull-${++n}`;
    pending.set(id, uri);
    t.send(JSON.stringify({ jsonrpc: "2.0", id, method: "textDocument/diagnostic", params: { textDocument: { uri } } }));
  };
  const schedule = (uri: string) => {
    clearTimeout(timers.get(uri));
    timers.set(
      uri,
      setTimeout(() => {
        timers.delete(uri);
        if (pulls && open.has(uri)) {
          pull(uri);
        }
      }, delay),
    );
  };
  const pullAll = () => void (pulls && open.forEach(pull));
  const emit = (m: string) => handlers.forEach((h) => h(m));

  const onMessage = (text: string) => {
    // the initialize reply comes first, before any didOpen
    if (auto && !initialized) {
      const caps = JSON.parse(text).result?.capabilities;
      initialized = !!caps;
      pulls = !!caps?.diagnosticProvider;
    }
    const likely =
      text.includes('"pull-') ||
      text.includes("workspace/diagnostic/refresh") ||
      text.includes("projectInitializationComplete") ||
      text.includes("client/registerCapability");
    if (!likely) {
      return emit(text);
    }
    const m = JSON.parse(text);
    if (typeof m.id === "string" && m.id.startsWith("pull-") && m.method === undefined) {
      const uri = pending.get(m.id);
      pending.delete(m.id);
      if (uri && open.has(uri) && m.result?.kind === "full") {
        emit(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "textDocument/publishDiagnostics",
            params: { uri, diagnostics: m.result.items },
          }),
        );
      }
      return;
    }
    if (m.method === "workspace/diagnostic/refresh" || m.method === "client/registerCapability") {
      t.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: null }));
      return m.method === "workspace/diagnostic/refresh" ? pullAll() : undefined;
    }
    if (m.method === "workspace/projectInitializationComplete") {
      pullAll();
    }
    emit(text);
  };
  const inner = (text: string) => onMessage(text);

  return {
    send(msg) {
      t.send(msg);
      if (!/"textDocument\/did(Open|Change|Save|Close)"/.test(msg)) {
        return;
      }
      const m = JSON.parse(msg);
      const uri: string | undefined = m.params?.textDocument?.uri;
      if (!uri) {
        return;
      }
      if (m.method === "textDocument/didClose") {
        open.delete(uri);
        clearTimeout(timers.get(uri));
        timers.delete(uri);
        return;
      }
      if (m.method === "textDocument/didOpen") {
        open.add(uri);
      }
      schedule(uri);
    },
    subscribe(h) {
      if (handlers.size === 0) {
        t.subscribe(inner);
      }
      handlers.add(h);
    },
    unsubscribe(h) {
      handlers.delete(h);
      if (handlers.size === 0) {
        t.unsubscribe(inner);
      }
    },
  };
}

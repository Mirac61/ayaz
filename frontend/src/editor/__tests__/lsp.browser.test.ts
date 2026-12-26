import { afterEach, expect, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { LSPClient, LSPPlugin, languageServerExtensions, type Transport } from "@codemirror/lsp-client";
import { editorExtensions } from "../editor";
import {
  applyCodeAction,
  CAPABILITIES,
  Files,
  callHierarchy,
  diagnosticHandlers,
  documentSymbols,
  formatBeforeSave,
  formatDocument,
  lspHoverExtension,
  newLspClient,
  resolveAction,
  showHover,
  workspaceSymbols,
} from "../lsp";
import { diagnosticsFor } from "../diagnostics";
import { semanticTokens } from "../semantic";
import { documentHighlight } from "../highlight";
import { go } from "@codemirror/lang-go";
import { budget } from "../budget";
import { setLanguagePacks } from "../../lang/packs";
import { NATIVE_PACKS } from "../../lang/__tests__/nativePacks";

// A fake language server: answers initialize, flags "bad" on didOpen, offers one completion.
function fakeServer(): Transport {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  return {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, completionProvider: {} } } });
      } else if (m.method === "textDocument/completion") {
        reply({ id: m.id, result: [{ label: "fmt.Println" }] });
      } else if (m.method === "textDocument/hover") {
        reply({
          id: m.id,
          result: { contents: { language: "go", value: `func ${"LongSignature".repeat(14)}() tailToken` } },
        });
      } else if (m.method === "textDocument/didOpen") {
        reply({
          method: "textDocument/publishDiagnostics",
          params: {
            uri: m.params.textDocument.uri,
            diagnostics: [
              { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, severity: 1, message: "bad word" },
            ],
          },
        });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
}

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

// C++ is formatted only with its pack
setLanguagePacks(NATIVE_PACKS);

test("markdown from the server is sanitized before it becomes tooltip HTML", async () => {
  const client = newLspClient("/r", { workspace: (c) => new Files(c, "w", "/r") });
  client.connect(fakeServer());
  await client.initializing;
  const el = document.body.appendChild(document.createElement("div"));
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "abc",
      extensions: [client.plugin("file:///r/a.go", "go")],
    }),
  });
  // A repo's doc comment is attacker-controlled text: hover, completion and signature help render it as HTML.
  const html = LSPPlugin.get(view)!.docToHTML('<img src=x onerror="alert(1)"><b>bold</b>', "markdown");
  expect(html).not.toContain("onerror");
  expect(html).toContain("<b>bold</b>");
});

test("long hover signatures wrap instead of being clipped", async () => {
  const client = newLspClient("/r", { workspace: (c) => new Files(c, "w", "/r") });
  client.connect(fakeServer());
  await client.initializing;
  const el = document.body.appendChild(document.createElement("div"));
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "abc",
      extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go"), lspHoverExtension],
    }),
  });

  expect(await showHover(view)).toBe(true);
  const tip = await vi.waitFor(() => {
    const node = el.querySelector<HTMLElement>(".cm-lsp-hover-tooltip");
    expect(node).not.toBeNull();
    return node!;
  });
  const pre = tip.querySelector<HTMLElement>("pre")!;
  expect(tip.textContent).toContain("tailToken");
  expect(getComputedStyle(pre).whiteSpace).toBe("pre-wrap");
  expect(getComputedStyle(pre).overflowWrap).toBe("anywhere");
  expect(pre.scrollWidth).toBeLessThanOrEqual(pre.clientWidth + 1);
});

test("applying a code action applies its workspace edit", async () => {
  const el = document.body.appendChild(document.createElement("div"));
  view = new EditorView({ parent: el, state: EditorState.create({ doc: "abc" }) });
  const edit = { changes: {} };
  const apply = vi.fn(async () => []);
  await applyCodeAction(view, { title: "Refactor", edit }, apply);
  expect(apply).toHaveBeenCalledWith(edit);
});

test("a server diagnostic shows as a lint marker", async () => {
  const client = new LSPClient({ rootUri: "file:///r", extensions: languageServerExtensions() }).connect(fakeServer());
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "bad word", extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go")] }),
  });
  await expect.poll(() => el.querySelector(".cm-lintRange-error")).not.toBeNull();
});

test("the diagnostics store sees what the server publishes, and the underline stays", async () => {
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: languageServerExtensions(),
    notificationHandlers: diagnosticHandlers("dw"),
  }).connect(fakeServer());
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "bad word", extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go")] }),
  });
  await expect.poll(() => el.querySelector(".cm-lintRange-error")).not.toBeNull();
  expect(diagnosticsFor("dw").counts()).toEqual({ errors: 1, warnings: 0 });
});

// Records what the client tells the server, answers formatting with one edit.
function recordingServer() {
  const sent: any[] = [];
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const t: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentFormattingProvider: true } } });
      } else if (m.method === "textDocument/formatting") {
        reply({
          id: m.id,
          result: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "X" }],
        });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  return { t, sent };
}

test("one file in two panes opens once, closes after the last view", async () => {
  const { t, sent } = recordingServer();
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: languageServerExtensions(),
    workspace: (c) => new Files(c, "w", "/r"),
  }).connect(t);
  await client.initializing;
  const mk = () => {
    const el = document.createElement("div");
    document.body.append(el);
    return new EditorView({
      parent: el,
      state: EditorState.create({ doc: "abc", extensions: [client.plugin("file:///r/a.go", "go")] }),
    });
  };
  const a = mk(),
    b = mk();
  const count = (m: string) => sent.filter((x) => x.method === m).length;
  await expect.poll(() => count("textDocument/didOpen")).toBe(1);
  a.destroy();
  await new Promise((r) => setTimeout(r, 100));
  expect(count("textDocument/didClose")).toBe(0);
  b.destroy();
  await expect.poll(() => count("textDocument/didClose")).toBe(1);
});

test("formatBeforeSave applies the server's edits", async () => {
  const { t } = recordingServer();
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "abc", extensions: [client.plugin("file:///r/a.go", "go")] }),
  });
  await formatBeforeSave(view);
  expect(view.state.doc.toString()).toBe("Xbc");
});

test("formatDocument falls back to external formatter for C++ when no LSP is attached", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "int main(){return 0;}\n" }),
  });
  const calls: { path: string; content: string }[] = [];
  const used = await formatDocument(view, {
    path: "src/main.cpp",
    runExternal: async (path, content) => {
      calls.push({ path, content });
      return "int main() {\n  return 0;\n}\n";
    },
  });
  expect(used).toBe("external");
  expect(calls).toEqual([{ path: "src/main.cpp", content: "int main(){return 0;}\n" }]);
  expect(view.state.doc.toString()).toBe("int main() {\n  return 0;\n}\n");
});

test("formatDocument skips external result if the document changed or tab switched while formatting", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "int x=1;\n" }),
  });
  const used = await formatDocument(view, {
    path: "a.c",
    runExternal: async () => {
      view!.dispatch({ changes: { from: 0, to: 0, insert: "// edited\n" } });
      return "int x = 1;\n";
    },
  });
  expect(used).toBe("skipped");
  expect(view.state.doc.toString()).toBe("// edited\nint x=1;\n");

  // Switching to another state with identical text must also not be clobbered.
  view.setState(EditorState.create({ doc: "int x=1;\n" }));
  const switched = await formatDocument(view, {
    path: "a.c",
    runExternal: async () => {
      view!.setState(EditorState.create({ doc: "int x=1;\n" }));
      return "int x = 1;\n";
    },
  });
  expect(switched).toBe("skipped");
  expect(view.state.doc.toString()).toBe("int x=1;\n");
});

test("formatDocument prefers connected LSP over external formatter, and propagates errors when forced", async () => {
  const { t } = recordingServer();
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "abc", extensions: [client.plugin("file:///r/a.cpp", "cpp")] }),
  });
  let extCalled = false;
  const used = await formatDocument(view, {
    path: "a.cpp",
    runExternal: async () => {
      extCalled = true;
      return "external";
    },
  });
  expect(used).toBe("lsp");
  expect(extCalled).toBe(false);
  expect(view.state.doc.toString()).toBe("Xbc");

  // Without LSP, save swallows errors while forced format propagates them.
  view.destroy();
  view = new EditorView({ parent: el, state: EditorState.create({ doc: "int a=1;" }) });
  const onSave = await formatDocument(view, {
    path: "a.cpp",
    runExternal: async () => {
      throw new Error("formatter not found: clang-format");
    },
  });
  expect(onSave).toBe("none");
  await expect(
    formatDocument(view, {
      path: "a.cpp",
      force: true,
      runExternal: async () => {
        throw new Error("formatter not found: clang-format");
      },
    }),
  ).rejects.toThrow("clang-format is not installed");
});

test("formatDocument does not start external formatter when LSP already spent the save timeout budget", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const t: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentFormattingProvider: true } } });
      }
      // Intentionally never reply to textDocument/formatting so it times out.
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "int a=1;", extensions: [client.plugin("file:///r/a.cpp", "cpp")] }),
  });
  let extCalled = false;
  const used = await formatDocument(view, {
    path: "a.cpp",
    runExternal: async () => {
      extCalled = true;
      return "int a = 1;";
    },
  });
  expect(used).toBe("none");
  expect(extCalled).toBe(false);
});

test("formatDocument with force falls back to external formatter when LSP rejects, and skips if buffer switched during LSP wait", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  let rejectNext = true;
  const t: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentFormattingProvider: true } } });
      } else if (m.method === "textDocument/formatting") {
        if (rejectNext) {
          reply({ id: m.id, error: { code: -32603, message: "clangd failed" } });
        }
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "int a=1;", extensions: [client.plugin("file:///r/a.cpp", "cpp")] }),
  });

  const used = await formatDocument(view, {
    path: "a.cpp",
    force: true,
    runExternal: async () => "int a = 1;",
  });
  expect(used).toBe("external");
  expect(view.state.doc.toString()).toBe("int a = 1;");

  // Switching buffer while LSP is in flight must skip external fallback rather than formatting the new buffer.
  let extCalled = false;
  rejectNext = true;
  const p = formatDocument(view, {
    path: "a.cpp",
    force: true,
    runExternal: async () => {
      extCalled = true;
      return "wrong";
    },
  });
  view.setState(EditorState.create({ doc: "int b=2;" }));
  expect(await p).toBe("skipped");
  expect(extCalled).toBe(false);
  expect(view.state.doc.toString()).toBe("int b=2;");

  // Forced format also falls back to external formatter when LSP times out, and ignores late LSP edits.
  let lateReply: (() => void) | null = null;
  const origSend = t.send;
  t.send = (raw) => {
    const m = JSON.parse(raw);
    if (m.method === "textDocument/formatting" && !rejectNext) {
      lateReply = () =>
        reply({
          id: m.id,
          result: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "LATE" }],
        });
      return;
    }
    origSend(raw);
  };
  rejectNext = false;
  view.setState(EditorState.create({ doc: "int c=3;", extensions: [client.plugin("file:///r/a.cpp", "cpp")] }));
  const afterTimeout = await formatDocument(view, {
    path: "a.cpp",
    force: true,
    timeoutMs: 30,
    runExternal: async () => "int c = 3;",
  });
  expect(afterTimeout).toBe("external");
  expect(view.state.doc.toString()).toBe("int c = 3;");
  (lateReply as (() => void) | null)?.();
  await new Promise((r) => setTimeout(r, 20));
  expect(view.state.doc.toString()).toBe("int c = 3;");

  // Switching to another buffer (even with identical/empty Text) during LSP wait skips both LSP and external fallback.
  let current = true;
  let extAfterSwitch = false;
  t.send = (raw) => {
    const m = JSON.parse(raw);
    if (m.method === "textDocument/formatting") {
      current = false;
      reply({
        id: m.id,
        result: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "WRONG" }],
      });
    }
  };
  view.setState(EditorState.create({ doc: "", extensions: [client.plugin("file:///r/a.cpp", "cpp")] }));
  const switchedLsp = await formatDocument(view, {
    path: "a.cpp",
    force: true,
    isCurrent: () => current,
    runExternal: async () => {
      extAfterSwitch = true;
      return "wrong";
    },
  });
  expect(switchedLsp).toBe("skipped");
  expect(extAfterSwitch).toBe(false);
  expect(view.state.doc.toString()).toBe("");
});

test("document symbols flatten with their container, workspace symbols map URIs to paths", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const pos = (line: number, character: number) => ({ start: { line, character }, end: { line, character } });
  const t: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1 } } });
      } else if (m.method === "textDocument/documentSymbol") {
        reply({
          id: m.id,
          result: [
            {
              name: "T",
              kind: 23,
              range: pos(0, 0),
              selectionRange: pos(0, 5),
              children: [{ name: "f", kind: 8, range: pos(1, 1), selectionRange: pos(1, 1) }],
            },
          ],
        });
      } else if (m.method === "workspace/symbol") {
        reply({
          id: m.id,
          result: [
            { name: "hello", kind: 12, location: { uri: "file:///r/sub/a.go", range: pos(3, 5) } },
            { name: "Println", kind: 12, containerName: "fmt", location: { uri: "file:///go/fmt/print.go", range: pos(9, 5) } },
          ],
        });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "abc", extensions: [client.plugin("file:///r/a.go", "go")] }),
  });
  expect(await documentSymbols(view, "/r")).toEqual([
    { name: "T", kind: 23, container: "", path: "a.go", line: 1, col: 5 },
    { name: "f", kind: 8, container: "T", path: "a.go", line: 2, col: 1 },
  ]);
  expect(await workspaceSymbols(view, "/r", "h")).toEqual([
    { name: "hello", kind: 12, container: "", path: "sub/a.go", line: 4, col: 5 },
    { name: "Println", kind: 12, container: "fmt", path: "/go/fmt/print.go", line: 10, col: 5 },
  ]);
});

// M44: an action that comes without its edit gets it through codeAction/resolve before it runs.
test("resolveAction fills in the edit when the server resolves", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const edit = { changes: { "file:///r/a.ts": [] } };
  const t: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      const caps = { textDocumentSync: 1, codeActionProvider: { resolveProvider: true } };
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: caps } });
      } else if (m.method === "codeAction/resolve") {
        reply({ id: m.id, result: { ...m.params, edit } });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", workspace: (c) => new Files(c, "w", "/r") }).connect(t);
  await client.initializing;
  view = new EditorView({
    state: EditorState.create({ doc: "x", extensions: [editorExtensions(), client.plugin("file:///r/a.ts", "typescript")] }),
  });
  expect(await resolveAction(view, { title: "Move", data: 1 })).toEqual({ title: "Move", data: 1, edit });
  const done = { title: "Has it", edit };
  expect(await resolveAction(view, done)).toBe(done);
});

// A server with semantic tokens: `fmt` is a namespace, `Println` a function; the delta answer turns Println into a type.
function tokenServer(sent: any[]): Transport {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  return {
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      if (m.method === "initialize") {
        reply({
          id: m.id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              semanticTokensProvider: {
                legend: { tokenTypes: ["namespace", "type", "function"], tokenModifiers: [] },
                full: { delta: true },
              },
            },
          },
        });
      } else if (m.method === "textDocument/semanticTokens/full") {
        reply({ id: m.id, result: { resultId: "1", data: [0, 0, 3, 0, 0, 0, 4, 7, 2, 0] } });
      } else if (m.method === "textDocument/semanticTokens/full/delta") {
        reply({ id: m.id, result: { resultId: "2", edits: [{ start: 8, deleteCount: 1, data: [1] }] } });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
}

// A server that answers every semantic-tokens request with null (it has none, or failed to compute them).
function noTokensServer(sent: any[]): Transport {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  return {
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      if (m.method === "initialize") {
        reply({
          id: m.id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              semanticTokensProvider: {
                legend: { tokenTypes: ["namespace", "type", "function"], tokenModifiers: [] },
                full: { delta: true },
              },
            },
          },
        });
      } else if (m.method.startsWith("textDocument/semanticTokens/")) {
        reply({ id: m.id, result: null });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
}

// A server that rejects every semantic-tokens request (timeout, dropped connection, broken server).
function failingTokensServer(sent: any[]): Transport {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  return {
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      if (m.method === "initialize") {
        reply({
          id: m.id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              semanticTokensProvider: {
                legend: { tokenTypes: ["namespace"], tokenModifiers: [] },
                full: { delta: true },
              },
            },
          },
        });
      } else if (m.method.startsWith("textDocument/semanticTokens/")) {
        reply({ id: m.id, error: { code: -32603, message: "boom" } });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
}

test("a failed semantic-tokens request is retried with backoff instead of every 250 ms", async () => {
  const sent: any[] = [];
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: [...languageServerExtensions(), { clientCapabilities: CAPABILITIES }],
  }).connect(failingTokensServer(sent));
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "fmt.Println",
      extensions: [editorExtensions(), go(), client.plugin("file:///r/a.go", "go"), semanticTokens],
    }),
  });
  const asks = () => sent.filter((m) => m.method.startsWith("textDocument/semanticTokens/")).length;
  await expect.poll(() => asks()).toBeGreaterThan(0);
  const first = asks();
  await new Promise((r) => setTimeout(r, 1200));
  // Retried (a reconnect heals), but with growing pauses: 250 ms, 500 ms, 1 s, not 250 ms each.
  expect(asks()).toBeGreaterThan(first);
  expect(asks()).toBeLessThanOrEqual(first + 3);
});

test("a server that answers semantic tokens with null is asked once, not every 250 ms", async () => {
  const sent: any[] = [];
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: [...languageServerExtensions(), { clientCapabilities: CAPABILITIES }],
  }).connect(noTokensServer(sent));
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "fmt.Println",
      extensions: [editorExtensions(), go(), client.plugin("file:///r/a.go", "go"), semanticTokens],
    }),
  });
  const asks = () => sent.filter((m) => m.method.startsWith("textDocument/semanticTokens/")).length;
  await expect.poll(() => asks()).toBeGreaterThan(0);
  const first = asks();
  await new Promise((r) => setTimeout(r, 1000)); // four retry windows
  expect(asks()).toBe(first);
});

test("semantic tokens colour the code over the syntax highlighting, and later changes ask for a delta", async () => {
  const sent: any[] = [];
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: [...languageServerExtensions(), { clientCapabilities: CAPABILITIES }],
  }).connect(tokenServer(sent));
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "fmt.Println",
      extensions: [editorExtensions(), go(), client.plugin("file:///r/a.go", "go"), semanticTokens],
    }),
  });
  const colour = (cls: string) => {
    const span = el.querySelector(`.${cls}`);
    return span && getComputedStyle(span).color;
  };
  // fn #8fb4f5
  await expect.poll(() => colour("cm-sem-function")).toBe("rgb(143, 180, 245)");
  // type #7ccfc4
  expect(colour("cm-sem-namespace")).toBe("rgb(124, 207, 196)");

  view.dispatch({ changes: { from: 0, insert: " " } });
  await expect.poll(() => sent.some((m) => m.method === "textDocument/semanticTokens/full/delta")).toBe(true);
  expect(sent.find((m) => m.method === "textDocument/semanticTokens/full/delta").params.previousResultId).toBe("1");
  await expect.poll(() => el.querySelector(".cm-sem-function")).toBeNull(); // Println is a type now
});

// K16 with tokens: the biggest document that gets them (400 KB, two tokens a line) must still type fast.
test("typing in a document full of semantic tokens stays fast", async () => {
  const lines = 19_000;
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const data: number[] = [];
  for (let i = 0; i < lines; i++) {
    data.push(i ? 1 : 0, 0, 3, 0, 0, 0, 4, 7, 2, 0);
  } // fmt and Println of "fmt.Println(a)"
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({
          id: m.id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              semanticTokensProvider: {
                legend: { tokenTypes: ["namespace", "type", "function"], tokenModifiers: [] },
                full: true,
              },
            },
          },
        });
      } else if (m.method === "textDocument/semanticTokens/full") {
        reply({ id: m.id, result: { data } });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r" }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  el.style.cssText = "height:600px;width:800px";
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "fmt.Println(a)\n".repeat(lines),
      extensions: [editorExtensions(), go(), client.plugin("file:///r/a.go", "go"), semanticTokens],
    }),
  });
  await expect.poll(() => el.querySelector(".cm-sem-function"), { timeout: 5000 }).not.toBeNull();
  const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
  const times: number[] = [];
  for (let i = 0; i < 20; i++) {
    const head = view.state.selection.main.head;
    const t = performance.now();
    view.dispatch({ changes: { from: head, insert: "x" }, selection: { anchor: head + 1 } });
    void view.contentDOM.offsetHeight;
    times.push(performance.now() - t);
    await frame();
  }
  times.sort((a, b) => a - b);
  console.warn(`SEMANTIC ${lines} lines, ${lines * 2} tokens: typing p95 ${times[18].toFixed(1)} max ${times[19].toFixed(1)} ms`);
  expect(times[18]).toBeLessThan(budget(8));
});

// A server with documentHighlight: every `foo` in the text, the one in `foo = 1` as a write.
test("occurrences of the symbol under the cursor get marked after a rest and clear when the cursor moves", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  let asked = 0;
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentHighlightProvider: true } } });
      } else if (m.method === "textDocument/documentHighlight") {
        asked++;
        const at = (character: number) => ({ start: { line: 0, character }, end: { line: 0, character: character + 3 } });
        reply({ id: m.id, result: [{ range: at(0), kind: 3 }, { range: at(10) }] });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", extensions: [{ clientCapabilities: CAPABILITIES }] }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "foo = 1; x(foo)",
      extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go"), documentHighlight],
    }),
  });
  view.dispatch({ selection: { anchor: 1 } });
  expect(el.querySelector(".cm-docHighlight")).toBeNull(); // not before the rest
  await expect.poll(() => el.querySelectorAll(".cm-docHighlight").length).toBe(2);
  expect(el.querySelectorAll(".cm-docHighlight-write").length).toBe(1);
  expect(el.querySelectorAll(".cm-docHighlight-tick").length).toBe(1); // deduplicated per line, write wins
  expect(el.querySelectorAll(".cm-docHighlight-tick-write").length).toBe(1);
  view.dispatch({ selection: { anchor: 6 } });
  expect(el.querySelector(".cm-docHighlight")).toBeNull(); // moving clears at once
  expect(el.querySelector(".cm-docHighlight-tick")).toBeNull();
  view.dispatch({ selection: { anchor: 1 }, changes: { from: 7, insert: " " } });
  await new Promise((r) => setTimeout(r, 100));
  expect(asked).toBe(1); // nothing is asked per key
});

test("highlight ruler deduplicates per line with write taking precedence and caps tick count", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  let mode: "dedupe" | "cap" = "dedupe";
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, documentHighlightProvider: true } } });
      } else if (m.method === "textDocument/documentHighlight") {
        if (mode === "dedupe") {
          reply({
            id: m.id,
            result: [
              // line 0: read before write -> write must still win
              { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, kind: 2 },
              { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } }, kind: 3 },
              // line 2: read only
              { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 3 } }, kind: 2 },
            ],
          });
        } else {
          reply({
            id: m.id,
            result: Array.from({ length: 250 }, (_, line) => ({
              range: { start: { line, character: 0 }, end: { line, character: 3 } },
              kind: 2,
            })),
          });
        }
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", extensions: [{ clientCapabilities: CAPABILITIES }] }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "foo + foo = 1\nbar\nfoo",
      extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go"), documentHighlight],
    }),
  });
  view.dispatch({ selection: { anchor: 1 } });
  await expect.poll(() => el.querySelectorAll(".cm-docHighlight").length).toBe(3);
  expect(el.querySelectorAll(".cm-docHighlight-tick").length).toBe(2);
  expect(el.querySelectorAll(".cm-docHighlight-tick-write").length).toBe(1);

  mode = "cap";
  view.setState(
    EditorState.create({
      doc: "foo\n".repeat(250),
      extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go"), documentHighlight],
    }),
  );
  view.dispatch({ selection: { anchor: 1 } });
  await expect.poll(() => el.querySelectorAll(".cm-docHighlight-tick").length).toBe(200);
});

// A server with a call hierarchy: `run` is called from two places in b.go and calls `helper` in c.go.
test("call hierarchy gives the call sites of the callers and the definitions of the callees", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const at = (line: number, c: number, len = 3) => ({ start: { line, character: c }, end: { line, character: c + len } });
  const item = (name: string, uri: string) => ({ name, uri, range: at(0, 0, 10), selectionRange: at(4, 5) });
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, callHierarchyProvider: true } } });
      } else if (m.method === "textDocument/prepareCallHierarchy") {
        reply({ id: m.id, result: [item("run", "file:///r/a.go")] });
      } else if (m.method === "callHierarchy/incomingCalls") {
        reply({ id: m.id, result: [{ from: item("main", "file:///r/b.go"), fromRanges: [at(7, 1), at(9, 1)] }] });
      } else if (m.method === "callHierarchy/outgoingCalls") {
        reply({ id: m.id, result: [{ to: item("helper", "file:///r/c.go"), fromRanges: [at(1, 1)] }] });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", extensions: [{ clientCapabilities: CAPABILITIES }] }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "func run() {}", extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go")] }),
  });
  const pos = (l: { path: string; line: number; col: number }) => `${l.path}:${l.line}:${l.col}`;
  expect((await callHierarchy(view, "/r", "incoming"))!.map(pos)).toEqual(["b.go:8:1", "b.go:10:1"]);
  expect((await callHierarchy(view, "/r", "outgoing"))!.map(pos)).toEqual(["c.go:5:5"]);
});

test("a server without call hierarchy says so", async () => {
  const client = new LSPClient({ rootUri: "file:///r", extensions: languageServerExtensions() }).connect(fakeServer());
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({ doc: "bad word", extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go")] }),
  });
  await expect(callHierarchy(view, "/r", "incoming")).rejects.toThrow("no call hierarchy");
});

test("a stale semanticTokens/full null response does not clear tokens of a newer document", async () => {
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  let firstReqId: number | null = null;
  let reqCount = 0;
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({
          id: m.id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              semanticTokensProvider: {
                legend: { tokenTypes: ["function"], tokenModifiers: [] },
                full: true,
              },
            },
          },
        });
      } else if (m.method === "textDocument/semanticTokens/full") {
        reqCount++;
        if (reqCount === 1) {
          firstReqId = m.id; // hold the first request until after the second succeeds
        } else {
          reply({ id: m.id, result: { data: [0, 0, 3, 0, 0] } });
        }
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({ rootUri: "file:///r", extensions: [{ clientCapabilities: CAPABILITIES }] }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "foo()",
      extensions: [editorExtensions(), client.plugin("file:///r/a.go", "go"), semanticTokens],
    }),
  });
  await expect.poll(() => reqCount).toBe(1);
  view.dispatch({ changes: { from: 0, to: 3, insert: "bar" } });
  await expect.poll(() => el.querySelectorAll(".cm-sem-function").length).toBe(1);
  reply({ id: firstReqId, result: null });
  await new Promise((r) => setTimeout(r, 80));
  expect(el.querySelectorAll(".cm-sem-function").length).toBe(1);
});

test("formatDocument names the install command when the formatter is missing", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc: "if true;then\n" }) });
  await expect(
    formatDocument(view, {
      path: "a.sh",
      force: true,
      runExternal: async () => {
        throw new Error("formatter not found: prettier");
      },
    }),
  ).rejects.toThrow("prettier is not installed: npm i -g --prefix ~/.local prettier");
});

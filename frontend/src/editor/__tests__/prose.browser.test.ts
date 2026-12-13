import { afterEach, expect, test, vi } from "vitest";
import { undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { LSPClient, LSPPlugin, serverDiagnostics, type Transport } from "@codemirror/lsp-client";
import { backend } from "../../core/backend";
import { loadSettings, toggleProse } from "../../core/settings";
import { diagnosticsFor, dropDiagnostics } from "../diagnostics";
import { createState, editorExtensions, settingsEffects } from "../editor";
import { closeLsp, diagnosticHandlers } from "../lsp";
import { ProseClient, closeProse, proseCheck, proseCount } from "../prose";

const views: EditorView[] = [];

afterEach(async () => {
  vi.useRealTimers();
  while (views.length) {
    const v = views.pop()!;
    const parent = v.dom.parentElement;
    v.destroy();
    parent?.remove();
  }
  await new Promise((r) => setTimeout(r, 0));
  closeProse("ws-prose-live");
  closeLsp("ws-prose-live");
  vi.restoreAllMocks();
  loadSettings("");
  dropDiagnostics("ws-prose");
  dropDiagnostics("ws-prose-live");
});

function mount(doc: string, extensions: any[]) {
  const el = document.createElement("div");
  document.body.append(el);
  const view = new EditorView({
    parent: el,
    state: EditorState.create({ doc, extensions: [editorExtensions(), ...extensions] }),
  });
  views.push(view);
  return { view, el };
}

function fakeProseServer() {
  const sent: any[] = [];
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: {} } });
      } else if (m.method === "textDocument/didOpen") {
        reply({
          method: "textDocument/publishDiagnostics",
          params: {
            uri: m.params.textDocument.uri,
            diagnostics: [
              {
                range: { start: { line: 0, character: 5 }, end: { line: 0, character: 9 } },
                message: "Did you mean 'the'?",
              },
            ],
          },
        });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  return { transport, sent, reply };
}

test("underlines the diagnostic range with .cm-prose and shifts it on edits before it", async () => {
  loadSettings('{"prose": true}');
  const { transport, reply } = fakeProseServer();
  const client = new ProseClient(transport, "file:///r");
  const { view, el } = mount("Read teh book.", [proseCheck("ws-prose", "/r", "a.md", client)]);

  await expect.poll(() => el.querySelector(".cm-prose")?.textContent).toBe("teh ");
  expect(el.querySelector(".cm-prose")?.getAttribute("title")).toBe("Did you mean 'the'?");

  view.dispatch({ changes: { from: 0, insert: "Now " } });
  const mark = el.querySelector(".cm-prose");
  expect(mark?.textContent).toBe("teh ");
  expect(view.posAtDOM(mark!, 0)).toBe(9);
  expect(view.posAtDOM(mark!, mark!.childNodes.length)).toBe(13);

  // Deleting the underlined word removes the empty decoration cleanly; zero-length server ranges are ignored too.
  view.dispatch({ changes: { from: 9, to: 13, insert: "" } });
  expect(el.querySelector(".cm-prose")).toBeNull();
  reply({
    method: "textDocument/publishDiagnostics",
    params: {
      uri: "file:///r/a.md",
      diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, message: "empty" }],
    },
  });
  await Promise.resolve();
  expect(el.querySelector(".cm-prose")).toBeNull();
});

test("prose: false sends no didOpen and adds no .cm-prose; .go files get no .cm-prose", async () => {
  const { transport, sent } = fakeProseServer();
  const client = new ProseClient(transport, "file:///r");
  await client.initialized;

  loadSettings('{"prose": false}');
  const off = mount("Read teh book.", [proseCheck("ws-prose", "/r", "a.md", client)]);
  await Promise.resolve();
  await Promise.resolve();
  expect(sent.filter((m) => m.method === "textDocument/didOpen")).toHaveLength(0);
  expect(off.el.querySelector(".cm-prose")).toBeNull();

  loadSettings('{"prose": true}');
  const goFile = mount("package main // teh", [proseCheck("ws-prose", "/r", "a.go", client)]);
  await Promise.resolve();
  await Promise.resolve();
  expect(sent.filter((m) => m.method === "textDocument/didOpen")).toHaveLength(0);
  expect(goFile.el.querySelector(".cm-prose")).toBeNull();
});

test("leaves LSPPlugin.get(view) untouched and coexists with program diagnostics in Markdown", async () => {
  loadSettings('{"prose": true}');
  const lspHandlers = new Set<(m: string) => void>();
  const lspReply = (o: object) => queueMicrotask(() => lspHandlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const lspTransport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        lspReply({ id: m.id, result: { capabilities: { textDocumentSync: 1 } } });
      } else if (m.method === "textDocument/didOpen") {
        lspReply({
          method: "textDocument/publishDiagnostics",
          params: {
            uri: m.params.textDocument.uri,
            diagnostics: [
              {
                range: { start: { line: 0, character: 14 }, end: { line: 0, character: 22 } },
                severity: 1,
                message: "Broken link",
              },
            ],
          },
        });
      }
    },
    subscribe: (h) => void lspHandlers.add(h),
    unsubscribe: (h) => void lspHandlers.delete(h),
  };
  const lspClient = new LSPClient({
    rootUri: "file:///r",
    extensions: [serverDiagnostics()],
    notificationHandlers: diagnosticHandlers("ws-prose", "marksman"),
  }).connect(lspTransport);
  await lspClient.initializing;

  const { transport: proseTransport } = fakeProseServer();
  const proseClient = new ProseClient(proseTransport, "file:///r");

  const { view, el } = mount("Read teh book [broken](missing.md)", [
    lspClient.plugin("file:///r/a.md", "markdown"),
    proseCheck("ws-prose", "/r", "a.md", proseClient),
  ]);

  expect(LSPPlugin.get(view)?.client).toBe(lspClient);
  expect(LSPPlugin.get(view)?.uri).toBe("file:///r/a.md");

  await expect.poll(() => el.querySelector(".cm-lintRange-error")?.textContent).toBe("[broken]");
  await expect.poll(() => el.querySelector(".cm-prose")?.textContent).toBe("teh ");
  expect(el.querySelector(".cm-lintRange-error")).not.toBeNull();
  expect(el.querySelector(".cm-prose")).not.toBeNull();
  expect(diagnosticsFor("ws-prose").counts()).toEqual({ errors: 1, warnings: 0 });
});

test("createState wires proseCheck and reconfigures it live when settingsEffects run", async () => {
  const dec = new TextDecoder();
  const harperSent: any[] = [];
  vi.spyOn(backend, "onLspStatus").mockImplementation(() => () => {});
  vi.spyOn(backend, "stream").mockImplementation(() => {
    let lang = "";
    const sock: any = {
      readyState: WebSocket.OPEN,
      binaryType: "arraybuffer",
      onopen: null,
      onmessage: null,
      onclose: null,
      send(bytes: Uint8Array) {
        const msg = JSON.parse(dec.decode(bytes));
        if (!lang && msg.lang) {
          lang = msg.lang;
          return;
        }
        if (lang === "harper") {
          harperSent.push(msg);
        }
        if (msg.method === "initialize") {
          queueMicrotask(() =>
            sock.onmessage?.({
              data: JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { textDocumentSync: 1 } } }),
            }),
          );
        } else if (lang === "harper" && msg.method === "textDocument/didOpen") {
          queueMicrotask(() =>
            sock.onmessage?.({
              data: JSON.stringify({
                jsonrpc: "2.0",
                method: "textDocument/publishDiagnostics",
                params: {
                  uri: msg.params.textDocument.uri,
                  diagnostics: [
                    {
                      range: { start: { line: 0, character: 5 }, end: { line: 0, character: 9 } },
                      message: "Did you mean 'the'?",
                    },
                  ],
                },
              }),
            }),
          );
        }
      },
      close() {
        sock.readyState = WebSocket.CLOSED;
        sock.onclose?.();
      },
    };
    queueMicrotask(() => sock.onopen?.());
    return sock as WebSocket;
  });

  loadSettings('{"prose": true}');
  const state = await createState("note.md", "Read teh book.", "ws-prose-live", "/r");
  const el = document.createElement("div");
  document.body.append(el);
  const view = new EditorView({ parent: el, state });
  views.push(view);

  await expect.poll(() => el.querySelector(".cm-prose")?.textContent).toBe("teh ");

  // Unrelated settings reload while prose stays true must not tear down and reopen the document.
  const opensBefore = harperSent.filter((m) => m.method === "textDocument/didOpen").length;
  view.dispatch({ effects: settingsEffects("note.md", view.state.doc) });
  expect(harperSent.filter((m) => m.method === "textDocument/didOpen")).toHaveLength(opensBefore);
  expect(el.querySelector(".cm-prose")?.textContent).toBe("teh ");

  // Turning prose off removes .cm-prose and sends didClose to harper-ls.
  loadSettings('{"prose": false}');
  view.dispatch({ effects: settingsEffects("note.md", view.state.doc) });
  expect(el.querySelector(".cm-prose")).toBeNull();
  expect(harperSent.some((m) => m.method === "textDocument/didClose")).toBe(true);

  // Session toggle (<Space>up) re-enables prose without changing settings.json.
  expect(toggleProse()).toBe(true);
  view.dispatch({ effects: settingsEffects("note.md", view.state.doc) });
  await expect.poll(() => el.querySelector(".cm-prose")?.textContent).toBe("teh ");
  expect(proseCount(view.state)).toBe(1);
});

function hoverAt(view: EditorView, pos: number) {
  const coords = view.coordsAtPos(pos)!;
  view.contentDOM.dispatchEvent(
    new MouseEvent("mousemove", {
      clientX: Math.round((coords.left + coords.right) / 2),
      clientY: Math.round((coords.top + coords.bottom) / 2),
      bubbles: true,
    }),
  );
}

test("hover over .cm-prose shows message and codeAction suggestions; click applies in one undo step", async () => {
  loadSettings('{"prose": true}');
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        reply({ id: m.id, result: { capabilities: { codeActionProvider: true } } });
      } else if (m.method === "textDocument/didOpen") {
        reply({
          method: "textDocument/publishDiagnostics",
          params: {
            uri: m.params.textDocument.uri,
            diagnostics: [
              {
                range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } },
                message: "Did you mean 'the'?",
              },
            ],
          },
        });
      } else if (m.method === "textDocument/codeAction") {
        reply({
          id: m.id,
          result: [
            {
              title: 'Replace with "the"',
              edit: {
                changes: {
                  [m.params.textDocument.uri]: [
                    { range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: "the" },
                  ],
                },
              },
            },
            {
              title: "Edit foreign file",
              edit: {
                changes: {
                  "file:///r/other.md": [
                    { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "X" },
                  ],
                },
              },
            },
          ],
        });
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };

  const client = new ProseClient(transport, "file:///r");
  const { view, el } = mount("Read teh book.", [proseCheck("ws-prose", "/r", "a.md", client)]);
  await expect.poll(() => el.querySelector(".cm-prose")?.textContent).toBe("teh");
  expect(proseCount(view.state)).toBe(1);

  hoverAt(view, 6);
  await expect.poll(() => view.dom.querySelector(".cm-prose-hover .cm-prose-msg")?.textContent).toBe("Did you mean 'the'?");
  const buttons = view.dom.querySelectorAll<HTMLButtonElement>(".cm-prose-action");
  expect(buttons).toHaveLength(1);
  expect(buttons[0].textContent).toBe('Replace with "the"');

  buttons[0].click();
  expect(view.state.doc.toString()).toBe("Read the book.");
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("Read teh book.");

  // Read-only editors show the message on hover without offering edit buttons.
  const ro = mount("Read teh book.", [EditorState.readOnly.of(true), proseCheck("ws-prose", "/r", "ro.md", client)]);
  await expect.poll(() => ro.el.querySelector(".cm-prose")?.textContent).toBe("teh");
  hoverAt(ro.view, 6);
  await expect.poll(() => ro.view.dom.querySelector(".cm-prose-hover .cm-prose-msg")?.textContent).toBe("Did you mean 'the'?");
  expect(ro.view.dom.querySelectorAll(".cm-prose-action")).toHaveLength(0);
});

test("hover shows only the message after 1.5 s when codeAction never answers", async () => {
  vi.useFakeTimers();
  loadSettings('{"prose": true}');
  const handlers = new Set<(m: string) => void>();
  const emit = (o: object) => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o })));
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        queueMicrotask(() => emit({ id: m.id, result: { capabilities: { codeActionProvider: true } } }));
      } else if (m.method === "textDocument/didOpen") {
        queueMicrotask(() =>
          emit({
            method: "textDocument/publishDiagnostics",
            params: {
              uri: m.params.textDocument.uri,
              diagnostics: [
                {
                  range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } },
                  message: "Spelling mistake",
                },
              ],
            },
          }),
        );
      }
      // textDocument/codeAction intentionally never replies
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };

  const client = new ProseClient(transport, "file:///r");
  const { view, el } = mount("Read teh book.", [proseCheck("ws-prose", "/r", "a.md", client)]);
  await vi.advanceTimersByTimeAsync(10);
  expect(el.querySelector(".cm-prose")?.textContent).toBe("teh");

  hoverAt(view, 6);
  await vi.advanceTimersByTimeAsync(350); // CodeMirror default 300ms hoverTime
  expect(view.dom.querySelector(".cm-prose-hover")).toBeNull();

  await vi.advanceTimersByTimeAsync(1500); // 1.5s codeAction timeout
  expect(view.dom.querySelector(".cm-prose-hover .cm-prose-msg")?.textContent).toBe("Spelling mistake");
  expect(view.dom.querySelectorAll(".cm-prose-action")).toHaveLength(0);
});

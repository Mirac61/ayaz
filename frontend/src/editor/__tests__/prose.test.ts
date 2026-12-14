import { afterEach, describe, expect, test, vi } from "vitest";
import { Text } from "@codemirror/state";
import type { Transport } from "@codemirror/lsp-client";
import { defaultKeymap } from "../../core/keymap";
import { DEFAULTS, parseSettings, proseOn, toggleProse } from "../../core/settings";
import type { Ctx } from "../../shell/commands/context";
import { viewCommands } from "../../shell/commands/view";
import { installHint } from "../lsp";
import { PROSE_TYPST, ProseClient, proseActions, proseLanguage, type ProsePublished } from "../prose";

afterEach(() => {
  vi.useRealTimers();
  if (proseOn()) {
    toggleProse();
  }
});

function fakeTransport(autoInit = true) {
  const sent: any[] = [];
  const handlers = new Set<(m: string) => void>();
  const emit = (msg: object) => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...msg })));
  const transport: Transport = {
    send(raw) {
      const msg = JSON.parse(raw);
      sent.push(msg);
      if (autoInit && msg.method === "initialize") {
        queueMicrotask(() => emit({ id: msg.id, result: { capabilities: {} } }));
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  return { transport, sent, emit };
}

test("proseLanguage maps Markdown, plain text and Typst, and skips code and virtual buffers", () => {
  expect(proseLanguage("a.md")).toBe("markdown");
  expect(proseLanguage("sub/README.MD")).toBe("markdown");
  expect(proseLanguage("a.txt")).toBe("plaintext");
  expect(proseLanguage("a.typ")).toBe(PROSE_TYPST ? "typst" : null);
  expect(proseLanguage("a.go")).toBeNull();
  expect(proseLanguage("a.tex")).toBeNull();
  expect(proseLanguage("head://a.md")).toBeNull();
  expect(proseLanguage("docs://01-overview.md")).toBeNull();
});

test("prose setting and harper-ls install hints", () => {
  expect(DEFAULTS.prose).toBe(false);
  expect(parseSettings('{"prose": true}').prose).toBe(true);
  expect(() => parseSettings('{"prose": "yes"}')).toThrow('"prose" must be a boolean');
  expect(installHint("harper-ls", "darwin")).toBe("brew install harper");
  expect(installHint("harper-ls", "linux-arch")).toBe("sudo pacman -S harper");
  expect(installHint("harper-ls", "linux")).toBe("cargo install harper-ls");
  expect(installHint("harper-ls", "windows")).toBe("cargo install harper-ls");
  expect(installHint("harper", "darwin")).toBe("brew install harper");
});

describe("ProseClient", () => {
  test("sends didOpen with languageId and text, debounces rapid didChange calls into one, and delivers publishDiagnostics", async () => {
    vi.useFakeTimers();
    const { transport, sent, emit } = fakeTransport();
    const received: ProsePublished[] = [];
    const client = new ProseClient(transport, "file:///r", (p) => received.push(p));
    client.open("file:///r/a.md", "markdown", "Hello wrold.");

    expect(await client.initialized).toBe(true);
    const openMsg = sent.find((m) => m.method === "textDocument/didOpen");
    expect(openMsg?.params.textDocument).toEqual({
      uri: "file:///r/a.md",
      languageId: "markdown",
      version: 1,
      text: "Hello wrold.",
    });

    client.change("file:///r/a.md", "Hello wrold 1");
    vi.advanceTimersByTime(100);
    client.change("file:///r/a.md", "Hello wrold 2");
    vi.advanceTimersByTime(100);
    client.change("file:///r/a.md", "Hello world.");
    expect(sent.filter((m) => m.method === "textDocument/didChange")).toHaveLength(0);

    vi.advanceTimersByTime(300);
    const changes = sent.filter((m) => m.method === "textDocument/didChange");
    expect(changes).toHaveLength(1);
    expect(changes[0].params).toEqual({
      textDocument: { uri: "file:///r/a.md", version: 4 },
      contentChanges: [{ text: "Hello world." }],
    });

    // A text given as a function is built once, when the debounce fires, not per keystroke.
    const build = vi.fn(() => "Lazy text.");
    client.change("file:///r/a.md", build);
    client.change("file:///r/a.md", build);
    expect(build).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(build).toHaveBeenCalledTimes(1);
    expect(sent.filter((m) => m.method === "textDocument/didChange").pop()?.params.contentChanges).toEqual([
      { text: "Lazy text." },
    ]);

    const diag = {
      uri: "file:///r/a.md",
      diagnostics: [{ range: { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } }, message: "Spelling" }],
    };
    emit({ method: "textDocument/publishDiagnostics", params: diag });
    expect(received).toEqual([diag]);

    client.close("file:///r/a.md");
    expect(sent.find((m) => m.method === "textDocument/didClose")?.params).toEqual({
      textDocument: { uri: "file:///r/a.md" },
    });
  });

  test("a text given as a function before initialize answers goes into didOpen as a string", async () => {
    const { transport, sent, emit } = fakeTransport(false);
    const client = new ProseClient(transport, "file:///r");
    client.open("file:///r/a.md", "markdown", "first");
    client.change("file:///r/a.md", () => "x");
    const init = sent.find((m) => m.method === "initialize");
    emit({ id: init.id, result: { capabilities: {} } });
    expect(await client.initialized).toBe(true);
    const open = sent.find((m) => m.method === "textDocument/didOpen");
    expect(open?.params.textDocument).toMatchObject({ version: 2, text: "x" });
    client.disconnect();
  });

  test("a server that never answers initialize blocks nothing", () => {
    vi.useFakeTimers();
    const { transport, sent } = fakeTransport(false);
    const client = new ProseClient(transport, "file:///r");
    client.open("file:///r/a.md", "markdown", "first");
    client.change("file:///r/a.md", "second");
    vi.advanceTimersByTime(1000);
    client.close("file:///r/a.md");
    expect(sent.map((m) => m.method)).toEqual(["initialize"]);
    client.disconnect();
  });
});

test("proseActions keeps up to 8 local edits for the target URI and drops foreign URIs and command-only actions", () => {
  const doc = Text.of(["Read teh book.", "An eror here."]);
  const uri = "file:///r/a.md";
  const reply = [
    {
      title: 'Replace with "the"',
      edit: {
        changes: {
          [uri]: [{ range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: "the" }],
        },
      },
    },
    {
      title: 'Replace with "tea"',
      edit: {
        documentChanges: [
          {
            textDocument: { uri },
            edits: [{ range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: "tea" }],
          },
        ],
      },
    },
    {
      title: "Edit another file",
      edit: {
        changes: {
          "file:///r/other.md": [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "X" }],
        },
      },
    },
    {
      title: "Add to dictionary",
      command: { title: "Add to dictionary", command: "harper.addToDict" },
    },
  ];
  expect(proseActions(reply, uri, doc)).toEqual([
    { title: 'Replace with "the"', changes: [{ from: 5, to: 8, insert: "the" }] },
    { title: 'Replace with "tea"', changes: [{ from: 5, to: 8, insert: "tea" }] },
  ]);

  const ten = Array.from({ length: 10 }, (_, i) => ({
    title: `Suggestion ${i + 1}`,
    edit: {
      changes: {
        [uri]: [{ range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: `s${i + 1}` }],
      },
    },
  }));
  expect(proseActions(ten, uri, doc)).toHaveLength(8);
  expect(proseActions(null, uri, doc)).toEqual([]);

  // Rejects actions with partially malformed edits, inverted ranges or overlapping ranges.
  expect(
    proseActions(
      [
        {
          title: "Half broken multi-edit",
          edit: {
            changes: {
              [uri]: [
                { range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: "the" },
                { range: { start: { line: -1, character: 0 }, end: { line: 0, character: 1 } }, newText: "bad" },
              ],
            },
          },
        },
        {
          title: "Inverted range",
          edit: {
            changes: {
              [uri]: [{ range: { start: { line: 0, character: 8 }, end: { line: 0, character: 5 } }, newText: "the" }],
            },
          },
        },
        {
          title: "Overlapping edits",
          edit: {
            changes: {
              [uri]: [
                { range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } }, newText: "a" },
                { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } }, newText: "b" },
              ],
            },
          },
        },
      ],
      uri,
      doc,
    ),
  ).toEqual([]);
});

test("prose.toggle flips session prose state, reconfigures editors and sits on <Space>up", () => {
  expect(defaultKeymap().find((b) => b.keys === "<Space>up")).toEqual({
    keys: "<Space>up",
    command: "prose.toggle",
    context: "normal",
  });

  const said: string[] = [];
  let reconfigured = 0;
  let emitted = 0;
  const ctx = {
    ed: {
      settingsChanged: () => void reconfigured++,
      emit: () => void emitted++,
    },
    say: (m: string) => void said.push(m),
    fail: () => {},
    setPicker: () => {},
  } as unknown as Ctx;

  const cmd = viewCommands(ctx).find((c) => c.id === "prose.toggle")!;
  expect(proseOn()).toBe(false);

  cmd.run();
  expect(proseOn()).toBe(true);
  expect(reconfigured).toBe(1);
  expect(emitted).toBe(1);

  cmd.run();
  expect(proseOn()).toBe(false);
  expect(reconfigured).toBe(2);
  expect(emitted).toBe(2);
  expect(said).toEqual(["Prose check on", "Prose check off"]);
});

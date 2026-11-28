import { afterEach, describe, expect, test, vi } from "vitest";
import type { Transport } from "@codemirror/lsp-client";
import { DEFAULTS, parseSettings } from "../core/settings";
import { installHint } from "./lsp";
import { PROSE_TYPST, ProseClient, proseLanguage, type ProsePublished } from "./prose";

afterEach(() => {
  vi.useRealTimers();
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

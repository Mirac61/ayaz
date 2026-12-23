import { completionContext } from "../completion";
import { describe, expect, test } from "vitest";
import { Text } from "@codemirror/state";
import {
  initializeError,
  addWorkspaceFolder,
  CAPABILITIES,
  capabilitiesFor,
  fileOps,
  fileUri,
  installHint,
  streamTransport,
  toChanges,
  uriPath,
} from "../lsp";
import { serverFor, setUserServers } from "../../lang/registry";
import { setPlatform } from "../platform";
import { setLanguagePacks } from "../../lang/packs";
import { NATIVE_PACKS } from "../../lang/__tests__/nativePacks";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);

const dec = new TextDecoder();

function fakeSocket(state: number) {
  const sent: string[] = [];
  const sock: any = { readyState: state, send: (b: Uint8Array) => sent.push(dec.decode(b)), close() {} };
  return { sock, sent };
}

describe("streamTransport", () => {
  test("queues until open, then sends hello first", () => {
    const { sock, sent } = fakeSocket(0);
    const t = streamTransport(sock, { ws: "w", lang: "go" }, () => {});
    t.send("a");
    t.send("b");
    expect(sent).toEqual([]);
    sock.readyState = 1;
    sock.onopen();
    expect(sent).toEqual(['{"ws":"w","lang":"go"}', "a", "b"]);
    t.send("c");
    expect(sent[sent.length - 1]).toBe("c");
  });

  test("decodes frames for subscribers, unsubscribe stops them", () => {
    const { sock } = fakeSocket(1);
    const t = streamTransport(sock, {}, () => {});
    const got: string[] = [];
    const h = (m: string) => got.push(m);
    t.subscribe(h);
    sock.onmessage({ data: new TextEncoder().encode('{"ä":1}').buffer });
    t.unsubscribe(h);
    sock.onmessage({ data: new TextEncoder().encode("{}").buffer });
    expect(got).toEqual(['{"ä":1}']);
  });

  test("workspace/applyEdit is answered here, not passed on", async () => {
    const { sock, sent } = fakeSocket(1);
    const edits: unknown[] = [];
    const t = streamTransport(
      sock,
      {},
      () => {},
      async (e) => (edits.push(e), true),
    );
    const got: string[] = [];
    t.subscribe((m) => got.push(m));
    sock.onmessage({
      data: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "workspace/applyEdit", params: { edit: { changes: {} } } }),
    });
    await Promise.resolve();
    expect(edits).toEqual([{ changes: {} }]);
    expect(got).toEqual([]);
    expect(JSON.parse(sent[0])).toEqual({ jsonrpc: "2.0", id: 7, result: { applied: true } });
  });

  test("workspace/configuration: gopls gets its hint settings, other sections null", () => {
    const { sock, sent } = fakeSocket(1);
    const t = streamTransport(sock, {}, () => {});
    const got: string[] = [];
    t.subscribe((m) => got.push(m));
    const params = { items: [{ section: "gopls" }, { section: "other" }] };
    sock.onmessage({ data: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "workspace/configuration", params }) });
    expect(got).toEqual([]);
    const reply = JSON.parse(sent[0]);
    expect(reply.id).toBe(3);
    expect(reply.result[0].hints.parameterNames).toBe(true);
    expect(reply.result[1]).toBeNull();
  });

  test("window/showDocument is acknowledged for copilot so the server does not steal focus with OS open", () => {
    const { sock, sent } = fakeSocket(1);
    const t = streamTransport(sock, { ws: "w", lang: "copilot" }, () => {});
    const got: string[] = [];
    t.subscribe((m) => got.push(m));
    sock.onmessage({
      data: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "window/showDocument",
        params: { uri: "https://github.com/login/device", external: true },
      }),
    });
    expect(got).toEqual([]);
    expect(JSON.parse(sent[0])).toEqual({ jsonrpc: "2.0", id: 11, result: { success: true } });
  });

  test("send on a closed stream throws, close is reported", () => {
    const { sock } = fakeSocket(3);
    let closed = 0;
    const t = streamTransport(sock, {}, () => closed++);
    expect(() => t.send("x")).toThrow();
    sock.onclose();
    expect(closed).toBe(1);
  });
});

test("fileUri escapes path segments", () => {
  expect(fileUri("/home/a b", "src/ü.go")).toBe("file:///home/a%20b/src/%C3%BC.go");
  expect(fileUri("/r")).toBe("file:///r");
});

test("uriPath: relative inside the workspace, absolute outside", () => {
  expect(uriPath("/r/my ws", "file:///r/my%20ws/a/b.go")).toBe("a/b.go");
  expect(uriPath("/r/my ws", "file:///usr/local/go/src/fmt/print.go")).toBe("/usr/local/go/src/fmt/print.go");
  expect(uriPath("/r", "file:///r2/x.go")).toBe("/r2/x.go");
  expect(uriPath("/r", "untitled:x")).toBeNull();
  expect(fileUri("/usr/x y.go")).toBe("file:///usr/x%20y.go");
});

test("serverFor: one server per language group", () => {
  expect(serverFor("a/main.go")).toEqual(["go", "gopls"]);
  expect(serverFor("x.c")).toEqual(["c", "clangd"]);
  expect(serverFor("x.h")).toEqual(["c", "clangd"]);
  expect(serverFor("x.HPP")).toEqual(["cpp", "clangd"]);
  expect(serverFor("x.tsx")).toEqual(["typescriptreact", "ts"]);
  expect(serverFor("x.mjs")).toEqual(["javascript", "ts"]);
  expect(serverFor("index.html")?.[1]).toBe("html");
  expect(serverFor("a.css")?.[1]).toBe("css");
  expect(serverFor("package.json")?.[1]).toBe("json");
  expect(serverFor("A.java")).toEqual(["java", "jdtls"]);
  expect(serverFor("README.md")).toEqual(["markdown", "marksman"]);
  expect(serverFor("notes.txt")).toBeUndefined();
  expect(serverFor("file:///usr/include/stdio.h")?.[1]).toBe("clangd");
});

const r = (l1: number, c1: number, l2: number, c2: number) => ({
  start: { line: l1, character: c1 },
  end: { line: l2, character: c2 },
});

test("fileOps: changes or documentChanges, in order, with file operations inside the folder", () => {
  const e = { range: r(0, 0, 0, 1), newText: "x" };
  expect(fileOps("/r", { changes: { "file:///r/a.go": [e], "file:///r/b.go": [] } })).toEqual([
    { kind: "edit", path: "a.go", edits: [e] },
  ]);
  expect(
    fileOps("/r", {
      changes: { "file:///r/ignored.go": [e] }, // documentChanges win
      documentChanges: [
        { kind: "create", uri: "file:///r/new.ts" },
        { textDocument: { uri: "file:///r/new.ts" }, edits: [e] },
        { kind: "rename", oldUri: "file:///r/a.ts", newUri: "file:///r/b.ts" },
        { kind: "delete", uri: "file:///r/old.ts" },
        { kind: "delete", uri: "file:///etc/passwd" }, // outside the folder: never
        { kind: "rename", oldUri: "file:///r/x.ts", newUri: "file:///tmp/x.ts" },
      ],
    }),
  ).toEqual([
    { kind: "create", path: "new.ts" },
    { kind: "edit", path: "new.ts", edits: [e] },
    { kind: "rename", from: "a.ts", to: "b.ts" },
    { kind: "delete", path: "old.ts" },
  ]);
});

test("toChanges: sorted offsets, clamped to the line and the doc", () => {
  const doc = Text.of(["ab", "cd"]);
  expect(
    toChanges(doc, [
      { range: r(1, 0, 1, 1), newText: "C" },
      { range: r(0, 0, 0, 9), newText: "A" },
      { range: r(5, 0, 5, 0), newText: "!" },
    ]),
  ).toEqual([
    { from: 0, to: 2, insert: "A" },
    { from: 3, to: 4, insert: "C" },
    { from: 5, to: 5, insert: "!" },
  ]);
});

test("installHint: platform-specific installation commands for Windows, macOS, and Linux distros", () => {
  // Typst LSP (tinymist)
  expect(installHint("tinymist", "darwin")).toBe("brew install tinymist");
  expect(installHint("tinymist", "windows")).toBe("winget install tinymist");
  expect(installHint("tinymist", "linux-arch")).toBe("sudo pacman -S tinymist");
  expect(installHint("tinymist", "linux-fedora")).toBe("sudo dnf install tinymist");
  expect(installHint("tinymist", "linux-debian")).toBe("cargo install --locked tinymist, or brew install tinymist");
  expect(installHint("tinymist", "linux")).toBe("cargo install --locked tinymist");
  expect(installHint("marksman", "darwin")).toBe("brew install marksman");

  // Typst compiler
  expect(installHint("typst", "darwin")).toBe("brew install typst");
  expect(installHint("typst", "windows")).toBe("winget install typst");
  expect(installHint("typst", "linux-debian")).toBe("sudo apt install typst");

  // ElixirLS and TerraformLS: no official Arch package, and ElixirLS needs a Windows wrapper.
  expect(installHint("elixir", "linux-arch")).toContain("AUR");
  expect(installHint("elixir", "windows")).toContain("elixir-ls.bat");
  expect(installHint("terraform", "linux-arch")).toContain("AUR");

  // clangd
  expect(installHint("clangd", "darwin")).toBe("xcode-select --install, or brew install llvm");
  expect(installHint("clangd", "windows")).toBe("winget install LLVM.LLVM");
  expect(installHint("clangd", "linux-debian")).toBe("sudo apt install clangd");
  expect(installHint("clangd", "linux-arch")).toBe("sudo pacman -S clang");
  expect(installHint("clangd", "linux-fedora")).toBe("sudo dnf install clang-tools-extra");

  // Cross-platform package managers (same everywhere)
  expect(installHint("gopls", "windows")).toBe("go install golang.org/x/tools/gopls@latest");
  expect(installHint("ts", "windows")).toBe("npm i -g typescript-language-server typescript");
  expect(installHint("pyright", "windows")).toBe("npm i -g pyright");

  // setPlatform affects the default
  setPlatform("windows");
  expect(installHint("tinymist")).toBe("winget install tinymist");
  setPlatform("darwin");
  expect(installHint("tinymist")).toBe("brew install tinymist");
});

test("installHint: Vue, Svelte, Elixir, Nim and Terraform", () => {
  expect(installHint("vue", "linux")).toBe("npm i -g --prefix ~/.local @vue/language-server");
  expect(installHint("svelte", "darwin")).toBe("npm i -g --prefix ~/.local svelte-language-server");
  expect(installHint("nim", "windows")).toBe("nimble install nimlangserver");
  expect(installHint("elixir", "darwin")).toBe("brew install elixir-ls");
  expect(installHint("elixir", "windows")).toContain("elixir-ls.bat");
  expect(installHint("terraform", "windows")).toBe("winget install Hashicorp.TerraformLanguageServer");
});

test("installHint: a configured command wins over the default install hint", () => {
  try {
    setUserServers({
      zls: { command: "zls --enable-snippets", extensions: ["zig"] },
      gopls: { command: "custom-gopls", extensions: ["go"] },
      vue: { command: "my-vue-ls", extensions: ["vue"] },
    });
    expect(installHint("zls")).toBe("zls not found in PATH");
    expect(installHint("unknown-server")).toBe("");
    expect(installHint("toString")).toBe("");
    // Installing the default server would not fix a configured command that is missing.
    expect(installHint("gopls")).toBe("custom-gopls not found in PATH");
    expect(installHint("vue")).toBe("my-vue-ls not found in PATH");
    // A built-in with no override keeps its install hint.
    expect(installHint("tinymist", "linux")).toBe("cargo install --locked tinymist");
    // Arguments do not turn the default binary into a custom one: the install command still helps.
    setUserServers({ gopls: { command: "gopls -remote=auto", extensions: ["go"] } });
    expect(installHint("gopls", "darwin")).toBe("go install golang.org/x/tools/gopls@latest");
  } finally {
    setUserServers({});
  }
});

test("capabilitiesFor: only pull servers announce textDocument.diagnostic", () => {
  expect((capabilitiesFor("roslyn").textDocument as Record<string, unknown>).diagnostic).toEqual({ dynamicRegistration: true });
  expect(capabilitiesFor("roslyn").workspace).toBe(CAPABILITIES.workspace);
  expect(capabilitiesFor("gopls")).toBe(CAPABILITIES);
  expect(capabilitiesFor()).toBe(CAPABILITIES);
});

test("addWorkspaceFolder: initialize gets the root as workspace folder, other messages stay", () => {
  const init = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { rootUri: "file:///Users/x/Demo", capabilities: { workspace: { applyEdit: true }, textDocument: {} } },
  });
  const p = JSON.parse(addWorkspaceFolder(init)).params;
  expect(p.workspaceFolders).toEqual([{ uri: "file:///Users/x/Demo", name: "Demo" }]);
  expect(p.capabilities.workspace).toEqual({ applyEdit: true, workspaceFolders: true });
  expect(p.capabilities.textDocument).toEqual({});
  const other = JSON.stringify({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { text: '"initialize"' } });
  expect(addWorkspaceFolder(other)).toBe(other);
});

test("installHint: roslyn installs as a dotnet tool", () => {
  expect(installHint("roslyn", "darwin")).toContain("roslyn-language-server");
});

test("completionContext: only the server's trigger characters count as trigger", () => {
  expect(completionContext(".", ["."])).toEqual({ triggerKind: 2, triggerCharacter: "." });
  expect(completionContext("p", ["."])).toEqual({ triggerKind: 1 });
  expect(completionContext("", ["."])).toEqual({ triggerKind: 1 });
});

test("initializeError: only a server's error reply is told, with what to do for TypeScript", () => {
  const e = { code: -32603, message: "No other valid TypeScript installation was found." };
  expect(initializeError("ts", e)).toBe(`ts: ${e.message} Install TypeScript 7: npm i -g typescript`);
  expect(initializeError("gopls", { code: 1, message: "boom" })).toBe("gopls: boom");
  expect(initializeError("ts", new Error("Request timed out"))).toBeNull();
});

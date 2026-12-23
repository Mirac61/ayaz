import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { withPullDiagnostics } from "../pull";

const U = "file:///w/a.cs";
let sent: any[];
let got: any[];
let push: (m: object) => void;
let wrapped: ReturnType<typeof withPullDiagnostics>;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  got = [];
  let inner: (m: string) => void = () => {};
  wrapped = withPullDiagnostics(
    { send: (m) => sent.push(JSON.parse(m)), subscribe: (h) => (inner = h), unsubscribe: () => {} },
    300,
  );
  wrapped.subscribe((m) => got.push(JSON.parse(m)));
  push = (m) => inner(JSON.stringify(m));
});
afterEach(() => vi.useRealTimers());

const doc = (method: string, uri = U) =>
  wrapped.send(JSON.stringify({ jsonrpc: "2.0", method, params: { textDocument: { uri } } }));
const pulls = () => sent.filter((m) => m.method === "textDocument/diagnostic");

test("didOpen pulls once after the delay; bursts of didChange collapse", () => {
  doc("textDocument/didOpen");
  expect(pulls()).toHaveLength(0);
  vi.advanceTimersByTime(300);
  expect(pulls()).toHaveLength(1);
  expect(pulls()[0].id).toMatch(/^pull-/);
  doc("textDocument/didChange");
  doc("textDocument/didChange");
  doc("textDocument/didChange");
  vi.advanceTimersByTime(300);
  expect(pulls()).toHaveLength(2);
});

test("full result becomes publishDiagnostics; unchanged, errors and closed docs are dropped", () => {
  doc("textDocument/didOpen");
  vi.advanceTimersByTime(300);
  const id = pulls()[0].id;
  push({ jsonrpc: "2.0", id, result: { kind: "full", items: [{ message: "x" }] } });
  expect(got).toEqual([
    { jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: U, diagnostics: [{ message: "x" }] } },
  ]);

  doc("textDocument/didChange");
  vi.advanceTimersByTime(300);
  push({ jsonrpc: "2.0", id: pulls()[1].id, result: { kind: "unchanged", resultId: "1" } });
  doc("textDocument/didChange");
  vi.advanceTimersByTime(300);
  push({ jsonrpc: "2.0", id: pulls()[2].id, error: { code: -1, message: "no" } });
  doc("textDocument/didChange");
  vi.advanceTimersByTime(300);
  const late = pulls()[3].id;
  doc("textDocument/didClose");
  push({ jsonrpc: "2.0", id: late, result: { kind: "full", items: [] } });
  expect(got).toHaveLength(1);
});

test("refresh is answered with null and re-pulls; it never reaches the handlers", () => {
  doc("textDocument/didOpen");
  vi.advanceTimersByTime(300);
  push({ jsonrpc: "2.0", id: 7, method: "workspace/diagnostic/refresh" });
  expect(sent).toContainEqual({ jsonrpc: "2.0", id: 7, result: null });
  expect(pulls()).toHaveLength(2);
  expect(got).toHaveLength(0);
});

test("projectInitializationComplete re-pulls; registerCapability is answered with null", () => {
  doc("textDocument/didOpen");
  vi.advanceTimersByTime(300);
  push({ jsonrpc: "2.0", method: "workspace/projectInitializationComplete", params: {} });
  expect(pulls()).toHaveLength(2);
  push({ jsonrpc: "2.0", id: 9, method: "client/registerCapability", params: { registrations: [] } });
  expect(sent).toContainEqual({ jsonrpc: "2.0", id: 9, result: null });
  expect(got.some((m) => m.method === "client/registerCapability")).toBe(false);
});

test("other messages pass through both ways", () => {
  const out = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "textDocument/hover", params: {} });
  wrapped.send(out);
  expect(sent).toEqual([JSON.parse(out)]);
  push({ jsonrpc: "2.0", id: 1, result: null });
  expect(got).toEqual([{ jsonrpc: "2.0", id: 1, result: null }]);
});

test("auto: pulls only from a server that announces diagnosticProvider", () => {
  for (const [capabilities, want] of [
    [{}, 0],
    [{ diagnosticProvider: { identifier: "typescript" } }, 1],
  ] as const) {
    const out: string[] = [];
    let inner: (m: string) => void = () => {};
    const t = withPullDiagnostics({ send: (m) => out.push(m), subscribe: (h) => (inner = h), unsubscribe: () => {} }, 300, true);
    t.subscribe(() => {});
    inner(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { capabilities } }));
    t.send(JSON.stringify({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: U } } }));
    vi.advanceTimersByTime(300);
    expect(out.filter((m) => m.includes('"textDocument/diagnostic"'))).toHaveLength(want);
  }
});

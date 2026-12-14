import { expect, test } from "vitest";
import { AcpClient, type AgentHost } from "../acp";
import { fakeAgent } from "../fakeAgent";
import { AgentTerminals, type AgentTerm } from "../terminals";

const tick = () => new Promise((r) => setTimeout(r, 0));

// A command that prints `out` and ends when the test calls finish(code).
function setup() {
  const opened: { line: string; title: string; cwd?: string; env?: Record<string, string> }[] = [];
  const terms: { out: string; finish(code: number): void; killed: number; released: number }[] = [];
  const terminals = new AgentTerminals(
    {
      open(line, title, o) {
        opened.push({ line, title, ...o });
        let done: (c: number) => void = () => {};
        const t = {
          out: "",
          killed: 0,
          released: 0,
          finish: (c: number) => done(c),
        };
        terms.push(t);
        const term: AgentTerm = {
          text: () => t.out,
          exit: new Promise<number>((r) => (done = r)),
          kill: () => void t.killed++,
          release: () => void t.released++,
        };
        return term;
      },
    },
    (path) => {
      if (!path.startsWith("/ws/")) {
        throw new Error(`${path} is outside the workspace`);
      }
    },
  );
  const a = fakeAgent();
  const host: AgentHost = {
    readTextFile: async () => "",
    writeTextFile: async () => {},
    requestPermission: async () => "cancelled",
    terminal: terminals,
  };
  const c = new AcpClient(a.transport, host);
  const call = async (method: string, params: object) => {
    const id = a.request(method, { sessionId: "s1", ...params });
    await tick();
    return a.replies.find((r) => r.id === id);
  };
  return { a, c, call, opened, terms };
}

test("the capability is announced only with a terminal host", async () => {
  const { a, c } = setup();
  await c.initialize();
  expect(a.got[0].params.clientCapabilities.terminal).toBe(true);
});

test("create, output, wait_for_exit: the output, then the exit code", async () => {
  const { call, opened, terms } = setup();
  const made = await call("terminal/create", { command: "go", args: ["test", "./a b"] });
  expect(made.result).toEqual({ terminalId: "term-1" });
  expect(opened[0]).toMatchObject({ line: "go test './a b'", title: "Agent: go test './a b'" });
  terms[0].out = "ok\n";
  expect((await call("terminal/output", { terminalId: "term-1" })).result).toEqual({ output: "ok\n", truncated: false });
  const waiting = call("terminal/wait_for_exit", { terminalId: "term-1" });
  terms[0].finish(3);
  expect((await waiting).result).toEqual({ exitCode: 3, signal: null });
  expect((await call("terminal/output", { terminalId: "term-1" })).result).toMatchObject({
    exitStatus: { exitCode: 3, signal: null },
  });
});

test("a command line without args is passed whole; env becomes a map", async () => {
  const { call, opened } = setup();
  await call("terminal/create", { command: "go test ./...", env: [{ name: "A", value: "1" }] });
  expect(opened[0]).toMatchObject({ line: "go test ./...", env: { A: "1" } });
});

test("outputByteLimit cuts from the start and sets truncated", async () => {
  const { call, terms } = setup();
  await call("terminal/create", { command: "x", outputByteLimit: 5 });
  terms[0].out = "0123456789";
  expect((await call("terminal/output", { terminalId: "term-1" })).result).toEqual({ output: "56789", truncated: true });
});

test("a cwd outside the workspace is refused with an error", async () => {
  const { call, opened } = setup();
  const r = await call("terminal/create", { command: "ls", cwd: "/etc" });
  expect(r.error.message).toContain("outside the workspace");
  expect(opened).toEqual([]);
  expect((await call("terminal/create", { command: "ls", cwd: "/ws/sub" })).result).toEqual({ terminalId: "term-1" });
});

test("create without a command is invalid params", async () => {
  const { call } = setup();
  expect((await call("terminal/create", {})).error.code).toBe(-32602);
});

test("kill keeps the output readable; release ends the command and forgets the id", async () => {
  const { call, terms } = setup();
  await call("terminal/create", { command: "x" });
  terms[0].out = "partial";
  await call("terminal/kill", { terminalId: "term-1" });
  expect(terms[0].killed).toBe(1);
  expect((await call("terminal/output", { terminalId: "term-1" })).result).toMatchObject({ output: "partial" });
  await call("terminal/release", { terminalId: "term-1" });
  expect(terms[0].released).toBe(1);
  expect((await call("terminal/output", { terminalId: "term-1" })).error.message).toContain("unknown terminal");
});

test("without a terminal host the methods stay unknown", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, {
    readTextFile: async () => "",
    writeTextFile: async () => {},
    requestPermission: async () => "cancelled",
  });
  await c.initialize();
  expect(a.got[0].params.clientCapabilities.terminal).toBe(false);
});

test("output drops the pane's exit notice and the blank rows under the text", async () => {
  const { call, terms } = setup();
  await call("terminal/create", { command: "x" });
  terms[0].out = "hello\n\n[process exited]\n\n\n\n";
  expect((await call("terminal/output", { terminalId: "term-1" })).result).toMatchObject({ output: "hello\n" });
});

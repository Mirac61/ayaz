import { expect, test } from "vitest";
import { AcpClient, parseOptions, sliceLines, type AgentHost, type SessionUpdate } from "../acp";
import { fakeAgent } from "../fakeAgent";

const host = (over: Partial<AgentHost> = {}): AgentHost => ({
  readTextFile: async () => "",
  writeTextFile: async () => {},
  requestPermission: async () => "cancelled",
  ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));

test("handshake order and prompt: chunks in order, then the stopReason", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  const seen: SessionUpdate[] = [];
  c.onUpdate = (_, u) => seen.push(u);
  await c.initialize();
  const sid = await c.newSession("/ws");
  const done = c.prompt(sid, [{ type: "text", text: "hi" }]);
  await tick();
  a.end();
  expect(await done).toBe("end_turn");
  expect(a.got.map((m) => m.method)).toEqual(["initialize", "session/new", "session/prompt"]);
  expect(a.got[0].params.clientCapabilities.fs).toEqual({ readTextFile: true, writeTextFile: true });
  expect(a.got[0].params.clientCapabilities.terminal).toBe(false);
  expect(a.got[1].params).toEqual({ cwd: "/ws", mcpServers: [] });
  expect(seen.map((u) => u.sessionUpdate)).toEqual([
    "available_commands_update",
    "agent_message_chunk",
    "agent_message_chunk",
    "tool_call",
    "tool_call_update",
    "usage_update",
  ]);
});

test("cancel during a prompt ends it with stopReason cancelled", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const sid = await c.newSession("/ws");
  const done = c.prompt(sid, [{ type: "text", text: "hi" }]);
  await tick();
  c.cancel(sid);
  expect(await done).toBe("cancelled");
  const last = a.got[a.got.length - 1];
  expect(last).toMatchObject({ method: "session/cancel", params: { sessionId: "s1" } });
  expect(last.id).toBeUndefined(); // a notification
});

test("an error answer rejects the open request", async () => {
  const a = fakeAgent({ failPrompt: "no credits" });
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const sid = await c.newSession("/ws");
  await expect(c.prompt(sid, [])).rejects.toThrow("no credits");
});

test("an unknown agent request gets method not found", async () => {
  const a = fakeAgent();
  new AcpClient(a.transport, host());
  const id = a.request("terminal/create", {});
  await tick();
  expect(a.replies.find((r) => r.id === id).error).toMatchObject({ code: -32601, message: "method not found: terminal/create" });
});

test("fs and permission requests go to the host, a host error is answered as an error", async () => {
  const a = fakeAgent({ edit: { path: "/ws/a.txt", text: "new" } });
  const writes: string[] = [];
  const c = new AcpClient(
    a.transport,
    host({
      writeTextFile: async (p, t) => void writes.push(`${p}=${t}`),
      requestPermission: async (_, opts) => opts[0].optionId,
    }),
  );
  await c.initialize();
  const sid = await c.newSession("/ws");
  void c.prompt(sid, []);
  await tick();
  expect(writes).toEqual(["/ws/a.txt=new"]);
  expect(a.replies.map((r) => r.result)).toEqual([{ outcome: { outcome: "selected", optionId: "once" } }, {}]);

  const b = fakeAgent();
  new AcpClient(b.transport, host({ readTextFile: async () => Promise.reject(new Error("outside workspace")) }));
  const id = b.request("fs/read_text_file", { path: "/etc/passwd" });
  await tick();
  expect(b.replies.find((r) => r.id === id).error.message).toBe("outside workspace");
});

test("a cancelled permission is answered as cancelled", async () => {
  const a = fakeAgent();
  new AcpClient(a.transport, host());
  const id = a.request("session/request_permission", { toolCall: { toolCallId: "t" }, options: [] });
  await tick();
  expect(a.replies.find((r) => r.id === id).result).toEqual({ outcome: { outcome: "cancelled" } });
});

test("a closing transport ends open requests with an error", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const sid = await c.newSession("/ws");
  const done = c.prompt(sid, []);
  await tick();
  a.hangUp();
  await expect(done).rejects.toThrow("The agent ended");
  await expect(c.newSession("/ws")).rejects.toThrow("The agent ended");
});

test("sliceLines: 1-based line and limit", () => {
  const t = "a\nb\nc\nd";
  expect(sliceLines(t)).toBe(t);
  expect(sliceLines(t, 2, 2)).toBe("b\nc");
  expect(sliceLines(t, 3)).toBe("c\nd");
  expect(sliceLines(t, undefined, 1)).toBe("a");
});

test("fs/read_text_file: path, line and limit reach the host, the text comes back", async () => {
  const a = fakeAgent();
  const calls: unknown[][] = [];
  new AcpClient(a.transport, host({ readTextFile: async (...x) => (calls.push(x), "b\nc") }));
  const id = a.request("fs/read_text_file", { path: "/ws/a", line: 2, limit: 2 });
  await tick();
  expect(calls).toEqual([["/ws/a", 2, 2]]);
  expect(a.replies.find((r) => r.id === id).result).toEqual({ content: "b\nc" });
});

test("bad params from the agent never reach the host", async () => {
  const a = fakeAgent();
  let hit = 0;
  new AcpClient(a.transport, host({ writeTextFile: async () => void hit++, readTextFile: async () => (hit++, "") }));
  const w = a.request("fs/write_text_file", { path: "/ws/a" });
  const r = a.request("fs/read_text_file", { path: "/ws/a", line: "2" });
  await tick();
  expect(hit).toBe(0);
  expect(a.replies.find((x) => x.id === w).error.code).toBe(-32602);
  expect(a.replies.find((x) => x.id === r).error.code).toBe(-32602);
});

test("a broken line or a null message is dropped, later messages still work", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  const seen: string[] = [];
  c.onUpdate = (_, u) => seen.push(u.sessionUpdate);
  a.raw("npx: installed 3 packages");
  a.raw("");
  a.raw("null");
  a.raw(
    JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "plan" } } }),
  );
  await tick();
  expect(seen).toEqual(["plan"]);
});

test("cancel answers open permission requests with cancelled, the host's later answer is dropped", async () => {
  const a = fakeAgent();
  let choose: (id: string) => void = () => {};
  const c = new AcpClient(a.transport, host({ requestPermission: () => new Promise((r) => (choose = r)) }));
  const id = a.request("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "t" }, options: [] });
  await tick();
  c.cancel("s1");
  choose("once");
  await tick();
  expect(a.replies.filter((r) => r.id === id).map((r) => r.result)).toEqual([{ outcome: { outcome: "cancelled" } }]);
});

test("a host that rejects a permission is answered as an error; a closed session serves nothing", async () => {
  const a = fakeAgent();
  let wrote = 0;
  const c = new AcpClient(
    a.transport,
    host({ requestPermission: () => Promise.reject(new Error("boom")), writeTextFile: async () => void wrote++ }),
  );
  const p = a.request("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "t" }, options: [] });
  await tick();
  expect(a.replies.find((r) => r.id === p).error.message).toBe("boom");
  c.close();
  a.request("fs/write_text_file", { path: "/ws/a", content: "x" });
  await tick();
  expect(wrote).toBe(0);
});

test("session/new brings the options (groups flattened, booleans left out), set_config_option answers with them", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const { sessionId, options } = await c.openSession("/ws");
  expect(options.map((o) => [o.id, o.category, o.currentValue])).toEqual([
    ["model", "model", "sonnet"],
    ["effort", "thought_level", "high"],
    ["mode", "mode", "default"],
  ]);
  expect(options[2].options.map((v) => v.name)).toEqual(["Ask", "Plan"]);
  const after = await c.setOption(sessionId, "model", "opus");
  expect(after[0].currentValue).toBe("opus");
  expect(a.got[a.got.length - 1].params).toEqual({ sessionId: "s1", configId: "model", value: "opus" });
});

test("models and modes of an older agent become options", async () => {
  const a = fakeAgent({ legacy: true });
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const { sessionId, options } = await c.openSession("/w");
  expect(options.map((o) => [o.id, o.currentValue])).toEqual([
    ["mode", "default"],
    ["model", "sonnet"],
  ]);
  const after = await c.setOption(sessionId, "model", "default");
  expect(after.find((o) => o.id === "model")?.currentValue).toBe("default");
  expect(a.got[a.got.length - 1]).toMatchObject({ method: "session/set_model", params: { sessionId: "s1", modelId: "default" } });
});

test("a mode notification during a pending model change survives the answer", async () => {
  const a = fakeAgent({ legacy: true });
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const { sessionId } = await c.openSession("/w");
  const pending = c.setOption(sessionId, "model", "default");
  // the agent switches to plan while the model change is still open
  a.raw(
    JSON.stringify({
      method: "session/update",
      params: { sessionId, update: { sessionUpdate: "current_mode_update", currentModeId: "plan" } },
    }),
  );
  const after = await pending;
  expect(after.find((o) => o.id === "mode")?.currentValue).toBe("plan");
});

test("parseOptions ignores what is not a select", () => {
  expect(parseOptions(undefined)).toEqual([]);
  expect(parseOptions([{ id: "x", type: "boolean" }, null, { id: "y", type: "select", options: "no" }])).toEqual([]);
});

test("a mode the agent switched itself survives a model change of an older agent", async () => {
  const a = fakeAgent({ legacy: true });
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  const { sessionId } = await c.openSession("/w");
  a.raw(
    JSON.stringify({
      method: "session/update",
      params: { sessionId, update: { sessionUpdate: "current_mode_update", currentModeId: "plan" } },
    }),
  );
  await tick();
  const after = await c.setOption(sessionId, "model", "default");
  expect(after.find((o) => o.id === "mode")?.currentValue).toBe("plan");
});

test("session/new carries the MCP servers of the settings, env as a list of name and value", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  c.mcpServers = [{ name: "files", command: "npx", args: ["-y", "srv", "."], env: { TOKEN: "x" } }];
  await c.newSession("/ws");
  expect(a.got[1].params.mcpServers).toEqual([
    { name: "files", command: "npx", args: ["-y", "srv", "."], env: [{ name: "TOKEN", value: "x" }] },
  ]);
  expect(c.skipped).toEqual([]);
});

test("no MCP servers in the settings: session/new keeps an empty list", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  await c.newSession("/ws");
  expect(a.got[1].params.mcpServers).toEqual([]);
});

test("a side session gets no MCP servers", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  c.mcpServers = [{ name: "files", command: "srv" }];
  await c.openSession("/ws", false);
  expect(a.got[1].params.mcpServers).toEqual([]);
});

test("an http MCP server is left out unless the agent reports http", async () => {
  const http = { name: "web", type: "http", url: "https://x.test/mcp", headers: { Authorization: "t" } };
  const no = fakeAgent();
  const c = new AcpClient(no.transport, host());
  await c.initialize();
  c.mcpServers = [http];
  await c.newSession("/ws");
  expect(no.got[1].params.mcpServers).toEqual([]);
  expect(c.skipped).toEqual(["web: the agent takes no http servers"]);

  const yes = fakeAgent({ http: true });
  const d = new AcpClient(yes.transport, host());
  await d.initialize();
  d.mcpServers = [http];
  await d.newSession("/ws");
  expect(yes.got[1].params.mcpServers).toEqual([
    { type: "http", name: "web", url: "https://x.test/mcp", headers: [{ name: "Authorization", value: "t" }] },
  ]);
});

test("an MCP server without a name or command is skipped with a note, not sent", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  c.mcpServers = [{ command: "srv" }, { name: "empty" }, { name: "ok", command: "srv" }];
  await c.newSession("/ws");
  expect(a.got[1].params.mcpServers).toEqual([{ name: "ok", command: "srv", args: [], env: [] }]);
  expect(c.skipped).toEqual(["#1: no name", "empty: no command"]);
});

test("an MCP server with an unknown type or a non-string env value is skipped with a note", async () => {
  const a = fakeAgent();
  const c = new AcpClient(a.transport, host());
  await c.initialize();
  c.mcpServers = [
    { name: "s", type: "sse", url: "https://x.test" },
    { name: "e", command: "srv", env: { A: { k: 1 } } },
    { name: "n", command: "srv", env: { PORT: 3000 } },
    { name: "a", command: "srv", args: ["ok", { toString: null }] },
    { name: "ok", type: "stdio", command: "srv" },
  ];
  await c.newSession("/ws");
  expect(a.got[1].params.mcpServers).toEqual([{ name: "ok", command: "srv", args: [], env: [] }]);
  expect(c.skipped).toEqual([
    's: type "sse" is not supported',
    "e: an env value is not a string",
    "n: an env value is not a string",
    "a: args must be a list of strings",
  ]);
});

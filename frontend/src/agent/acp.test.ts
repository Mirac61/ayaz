import { expect, test } from "vitest";
import { AcpClient, sliceLines, type AgentHost, type SessionUpdate } from "./acp";
import { fakeAgent } from "./fakeAgent";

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
    "agent_message_chunk",
    "agent_message_chunk",
    "tool_call",
    "tool_call_update",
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

import { expect, test } from "vitest";
import { fakeAgent } from "../agent/fakeAgent";
import { AgentSession, type AgentStatus } from "./agent";

const tick = () => new Promise((r) => setTimeout(r, 10));

function setup(over: { agent?: ReturnType<typeof fakeAgent>; read?: (p: string) => Promise<string> } = {}) {
  const a = over.agent ?? fakeAgent();
  const thread: string[] = [];
  const status: AgentStatus[] = [];
  const said: string[] = [];
  let connects = 0;
  const s = new AgentSession(
    "/ws",
    { setThread: async (md) => void thread.push(md) },
    () => (connects++, a.transport),
    () => "my-agent",
    over.read ?? (async () => "line1\nline2\nline3"),
    (st) => status.push(st),
    (t) => said.push(t),
  );
  return { a, s, thread, status, said, connects: () => connects };
}

test("ask connects once, streams into the thread and ends idle", async () => {
  const { a, s, thread, status, connects } = setup();
  const first = s.ask("explain");
  await tick();
  a.end();
  await first;
  expect(thread[thread.length - 1]).toContain("## You\n\nexplain\n\nHello world");
  expect(thread[thread.length - 1]).toContain("Edit a.txt");
  expect(status).toEqual(["working", "idle"]);
  const second = s.ask("again");
  await tick();
  a.end();
  await second;
  expect(connects()).toBe(1);
  expect(a.got.filter((m) => m.method === "initialize")).toHaveLength(1);
  expect(a.got.filter((m) => m.method === "session/prompt")).toHaveLength(2);
});

test("the selection goes along as a resource, else the file and line", async () => {
  const { a, s } = setup();
  const p = s.ask("what is this", { path: "a.go", line: 3, selection: "func x() {}" });
  await tick();
  a.end();
  await p;
  const prompt = a.got.find((m) => m.method === "session/prompt")!.params.prompt;
  expect(prompt[1]).toEqual({ type: "resource", resource: { uri: "file:///ws/a.go", text: "func x() {}" } });
  const q = s.ask("and here", { path: "b.go", line: 7 });
  await tick();
  a.end();
  await q;
  const last = a.got.filter((m) => m.method === "session/prompt")[1].params.prompt;
  expect(last[1].text).toContain("b.go, line 7");
});

test("cancel stops the answer and the status goes back to idle", async () => {
  const { a, s, status } = setup();
  const p = s.ask("long");
  await tick();
  s.cancel();
  await p;
  expect(status).toEqual(["working", "idle"]);
  expect(a.got.some((m) => m.method === "session/cancel")).toBe(true);
});

test("a second ask while working is refused", async () => {
  const { a, s, said } = setup();
  const p = s.ask("one");
  await tick();
  await s.ask("two");
  expect(said[0]).toContain("still working");
  a.end();
  await p;
});

test("reset starts an empty thread and a new session", async () => {
  const { a, s, thread, connects } = setup();
  const p = s.ask("one");
  await tick();
  a.end();
  await p;
  await s.reset();
  expect(thread[thread.length - 1]).toBe("");
  const q = s.ask("two");
  await tick();
  a.end();
  await q;
  expect(connects()).toBe(2);
  expect(thread[thread.length - 1]).not.toContain("one");
});

test("a missing command sets the status and names it", async () => {
  const { s, status, said } = setup();
  s.missingCommand("claude-agent");
  expect(status).toEqual(["missing"]);
  expect(said[0]).toContain("claude-agent not found");
  expect(said[0]).toContain("agent.command");
});

test("an agent that fails sets error, the next ask starts again", async () => {
  const { s, status, said, connects } = setup({ agent: fakeAgent({ failPrompt: "no credits" }) });
  await s.ask("hi");
  expect(status).toEqual(["working", "error"]);
  expect(said[0]).toContain("no credits");
  await s.ask("hi again");
  expect(connects()).toBe(2);
});

test("the agent reads files of the workspace by relative path, with line and limit", async () => {
  const reads: string[] = [];
  const { a, s } = setup({ read: async (p) => (reads.push(p), "l1\nl2\nl3") });
  const p = s.ask("x");
  await tick();
  const id = a.request("fs/read_text_file", { sessionId: "s1", path: "/ws/src/a.go", line: 2, limit: 1 });
  await tick();
  expect(reads).toEqual(["src/a.go"]);
  expect(a.replies.find((r) => r.id === id).result).toEqual({ content: "l2" });
  a.end();
  await p;
});

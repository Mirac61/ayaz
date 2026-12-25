import { beforeEach, expect, test, vi } from "vitest";
import { fakeAgent } from "../../agent/fakeAgent";
import { toMarkdown } from "../../agent/thread";
import { AgentSession, fileUri, type AgentStatus } from "../agent";

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  });
});

const tick = () => new Promise((r) => setTimeout(r, 10));

function setup(
  over: {
    agent?: ReturnType<typeof fakeAgent>;
    read?: (p: string) => Promise<string>;
    buffers?: Record<string, string>;
    // holds a permission question open until the test resolves it
    choose?: () => Promise<void>;
    // what the working tree looks like after the turn, per file, against the snapshot "snap1" ("" = no git repository)
    shell?: { snapshot?: string; changes?: { path: string; status: string }[] };
  } = {},
) {
  const a = over.agent ?? fakeAgent();
  const thread: string[] = [];
  const status: AgentStatus[] = [];
  const said: string[] = [];
  let connects = 0;
  const writes: [string, string][] = [];
  const kept: string[] = [];
  const picks: (number | undefined)[] = [];
  const asked: string[][] = [];
  const restored: string[] = [];
  const opened: string[] = [];
  const s = new AgentSession(
    "/ws",
    { changed: (t) => void thread.push(toMarkdown(t)) },
    () => (connects++, a.transport),
    () => "my-agent",
    over.read ?? (async () => "line1\nline2\nline3"),
    (st) => status.push(st),
    (t) => said.push(t),
    {
      buffer: (p) => over.buffers?.[p] ?? null,
      write: async (p, t) => void writes.push([p, t]),
      pending: () => (kept.length ? [] : writes.map(([p]) => p)),
      accept: () => void kept.push("keep"),
      reject: () => (kept.push("undo"), []),
      choose: async (_t, answers) => {
        asked.push(answers);
        await over.choose?.();
        return picks.length ? picks.shift() : 0;
      },
      ...(over.shell && {
        shell: {
          snapshot: async () => over.shell!.snapshot ?? "snap1",
          changedSince: async () => over.shell!.changes ?? [],
          restore: async (snap: string, path: string) => void restored.push(`${snap}:${path}`),
          open: (c) => void opened.push(c.path),
        },
      }),
    },
  );
  // no wait for an own title from the agent, unless a test sets one
  s.titleWait = 0;
  return { a, s, thread, status, said, writes, kept, picks, asked, restored, opened, connects: () => connects };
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
  expect(a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1")).toHaveLength(2);
});

test("a subscriber hears every change of the thread, until it unsubscribes", async () => {
  const { a, s } = setup();
  let heard = 0;
  const off = s.subscribe(() => heard++);
  const first = s.ask("explain");
  await tick();
  a.end();
  await first;
  expect(heard).toBeGreaterThan(0);
  off();
  const before = heard;
  const second = s.ask("again");
  await tick();
  a.end();
  await second;
  expect(heard).toBe(before);
});

test("the context the agent reports is kept, and cleared with a new conversation", async () => {
  const { a, s } = setup();
  const p = s.ask("hi");
  await tick();
  a.end();
  await p;
  expect(s.usage).toEqual({ used: 34200, size: 200000 });
  await s.reset();
  expect(s.usage).toBeNull();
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
  const last = a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1")[1].params.prompt;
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

test("two asks in the same tick: the second is refused, one prompt goes out", async () => {
  const { a, s, said } = setup();
  const p = s.ask("a");
  void s.ask("b");
  await tick();
  a.end();
  await p;
  expect(said[0]).toContain("still working");
  expect(a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1")).toHaveLength(1);
});

test("reset or dispose during an answer says nothing and leaves no error", async () => {
  const one = setup();
  const p = one.s.ask("long");
  await tick();
  await one.s.reset();
  await p;
  expect(one.status).toEqual(["working", "idle"]);
  expect(one.said).toEqual([]);

  const two = setup();
  const q = two.s.ask("long");
  await tick();
  two.s.dispose();
  await q;
  expect(two.said).toEqual([]);
  expect(two.status).toEqual(["working"]);
});

test("attach after dispose reports again (StrictMode runs the effect twice)", async () => {
  const { a, s, status } = setup();
  s.dispose();
  s.attach();
  const p = s.ask("x");
  await tick();
  a.end();
  await p;
  expect(status).toEqual(["working", "idle"]);
});

test("stop before the agent is connected sends no prompt", async () => {
  const { a, s, status } = setup();
  const p = s.ask("x");
  s.cancel();
  await p;
  expect(status).toEqual(["working", "idle"]);
  expect(a.got.some((m) => m.method === "session/prompt")).toBe(false);
});

test("a missing command shows one message and missing, whichever comes first: the close or the status", async () => {
  const closeFirst = setup();
  const p = closeFirst.s.ask("x");
  await tick();
  closeFirst.a.hangUp();
  await tick();
  closeFirst.s.missingCommand("claude-agent");
  await p;
  expect(closeFirst.status).toEqual(["working", "missing"]);
  expect(closeFirst.said).toHaveLength(1);

  const statusFirst = setup();
  const q = statusFirst.s.ask("x");
  await tick();
  statusFirst.s.missingCommand("claude-agent");
  statusFirst.a.hangUp();
  await q;
  expect(statusFirst.status).toEqual(["working", "missing"]);
  expect(statusFirst.said).toHaveLength(1);
});

test("fileUri encodes spaces and #, and handles Windows roots and a trailing slash", () => {
  expect(fileUri("/ws", "a b/c#d.go")).toBe("file:///ws/a%20b/c%23d.go");
  expect(fileUri("/ws/", "a.go")).toBe("file:///ws/a.go");
  expect(fileUri("C:\\ws", "a.go")).toBe("file:///C:/ws/a.go");
});

test("prepare starts the agent before the first question and brings its options", async () => {
  const { s, connects } = setup();
  await s.prepare();
  expect(s.options.map((o) => o.id)).toEqual(["model", "effort", "mode"]);
  await s.prepare();
  expect(connects()).toBe(1);
});

test("setOption changes the choice, the next question uses the same session", async () => {
  const { a, s } = setup();
  await s.prepare();
  await s.setOption("model", "opus");
  expect(s.options.find((o) => o.id === "model")?.currentValue).toBe("opus");
  const p = s.ask("hi");
  await tick();
  a.end();
  await p;
  await tick();
  // the chat and the one that writes the title
  expect(a.got.filter((m) => m.method === "session/new")).toHaveLength(2);
});

test("a config_option_update from the agent replaces the options; reset forgets them", async () => {
  const { a, s } = setup();
  await s.prepare();
  a.raw(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "s1",
        update: {
          sessionUpdate: "config_option_update",
          configOptions: [
            { id: "mode", name: "Mode", type: "select", currentValue: "plan", options: [{ value: "plan", name: "Plan" }] },
          ],
        },
      },
    }),
  );
  await tick();
  expect(s.options.map((o) => o.currentValue)).toEqual(["plan"]);
  await s.reset();
  expect(s.options).toEqual([]);
});

test("an earlier conversation opens read-only; the next question starts a new one", async () => {
  const { a, s, thread } = setup();
  s.open({
    id: "old",
    title: "old",
    at: 1,
    entries: [
      { kind: "user", text: "before" },
      { kind: "agent", text: "answer" },
    ],
  });
  expect(thread[thread.length - 1]).toContain("before");
  expect(a.got).toEqual([]);
  const p = s.ask("now");
  await tick();
  a.end();
  await p;
  expect(thread[thread.length - 1]).not.toContain("before");
  expect(thread[thread.length - 1]).toContain("now");
});

test("a file named as @path goes along as a resource; a name that is no file stays text", async () => {
  const { a, s } = setup({
    read: async (p) => {
      if (p !== "src/a.go") {
        throw new Error("no such file");
      }
      return "package a";
    },
  });
  const p = s.ask("explain @src/a.go and @nothing, mail me@x.org");
  await tick();
  a.end();
  await p;
  const prompt = a.got.find((m) => m.method === "session/prompt")!.params.prompt;
  expect(prompt[0].text).toContain("@src/a.go");
  expect(prompt.slice(1)).toEqual([{ type: "resource", resource: { uri: "file:///ws/src/a.go", text: "package a" } }]);
});

test("the agent's commands are kept (broken ones dropped) and forgotten on reset", async () => {
  const { s } = setup();
  await s.prepare();
  await tick();
  expect(s.commands).toEqual([
    { name: "review", description: "Review the changes", hint: "<branch>" },
    { name: "init", description: "", hint: undefined },
  ]);
  await s.reset();
  expect(s.commands).toEqual([]);
});

test("a write goes to the editors by its relative path, one outside the workspace is an error", async () => {
  const { a, s, writes } = setup();
  await s.prepare();
  const ok = a.request("fs/write_text_file", { sessionId: "s1", path: "/ws/src/a.txt", content: "new" });
  const up = a.request("fs/write_text_file", { sessionId: "s1", path: "/ws/../etc/x", content: "x" });
  const out = a.request("fs/write_text_file", { sessionId: "s1", path: "/etc/x", content: "x" });
  const dots = a.request("fs/write_text_file", { sessionId: "s1", path: "src/../../x", content: "x" });
  await tick();
  expect(writes).toEqual([["src/a.txt", "new"]]);
  expect(a.replies.find((r) => r.id === ok).error).toBeUndefined();
  for (const id of [up, out, dots]) {
    expect(a.replies.find((r) => r.id === id).error.message).toContain("outside the workspace");
  }
});

test("reading an open file gives its unsaved text", async () => {
  const { a, s } = setup({ buffers: { "src/a.go": "unsaved" } });
  await s.prepare();
  const id = a.request("fs/read_text_file", { sessionId: "s1", path: "/ws/src/a.go" });
  await tick();
  expect(a.replies.find((r) => r.id === id).result).toEqual({ content: "unsaved" });
});

test("the permission is asked as a list, a pick answers with its option, dismissing cancels", async () => {
  const { a, s, picks, asked } = setup({ agent: fakeAgent({ edit: { path: "/ws/a.txt", text: "x" } }) });
  picks.push(1);
  const q = s.ask("edit");
  await tick();
  a.end();
  await q;
  expect(asked[0]).toEqual(["Allow once", "Allow always", "Reject"]);
  expect(a.replies.find((r) => r.result?.outcome).result).toEqual({ outcome: { outcome: "selected", optionId: "always" } });
  const b = setup({ agent: fakeAgent({ edit: { path: "/ws/a.txt", text: "x" } }) });
  b.picks.push(undefined);
  const q2 = b.s.ask("edit");
  await tick();
  b.a.end();
  await q2;
  expect(b.a.replies.find((r) => r.result?.outcome).result).toEqual({ outcome: { outcome: "cancelled" } });
  expect(b.said.join()).toContain("closed without an answer");
});

test("allow always goes to the agent; Ayaz keeps asking what the agent asks, also for the same kind", async () => {
  const { a, s, picks, asked } = setup({ agent: fakeAgent({ edit: { path: "/ws/a.txt", text: "x" } }) });
  picks.push(1, 0);
  for (const q of ["one", "two"]) {
    const p = s.ask(q);
    await tick();
    a.end();
    await p;
  }
  expect(asked).toHaveLength(2);
});

test("auto mode allows without asking", async () => {
  const { a, s, asked } = setup({ agent: fakeAgent({ edit: { path: "/ws/a.txt", text: "x" } }) });
  s.auto = true;
  const q = s.ask("edit");
  await tick();
  a.end();
  await q;
  expect(asked).toHaveLength(0);
  expect(a.replies.find((r) => r.result?.outcome).result).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
});

test("a written file waits for keep or undo, which go to the editors", async () => {
  const { a, s, kept } = setup();
  await s.prepare();
  a.request("fs/write_text_file", { sessionId: "s1", path: "/ws/a.txt", content: "x" });
  a.request("fs/write_text_file", { sessionId: "s1", path: "/ws/b.txt", content: "y" });
  await tick();
  expect(s.changed).toEqual(["a.txt", "b.txt"]);
  s.undo();
  expect(s.changed).toEqual([]);
  expect(kept).toEqual(["undo"]);
  s.keep();
  expect(kept).toEqual(["undo", "keep"]);
});

test("after the first answer the agent writes a title, which names the conversation and its saved copy", async () => {
  const { a, s } = setup({ agent: fakeAgent({ title: '"Capitalise two words."' }) });
  const q = s.ask("edit story");
  await tick();
  a.end();
  await q;
  await tick();
  expect(s.title).toBe("Capitalise two words");
  expect(a.got.filter((m) => m.method === "session/new")).toHaveLength(2);
  void s.ask("second");
  await tick();
  expect(a.got.filter((m) => m.method === "session/new")).toHaveLength(2);
});

test("ask, auto and plan: plan is the agent's own mode, auto is Ayaz's", async () => {
  const { a, s } = setup();
  await s.prepare();
  expect(s.modes).toEqual(["ask", "auto", "plan"]);
  expect(s.mode).toBe("ask");
  await s.setMode("auto");
  expect(s.mode).toBe("auto");
  await s.setMode("plan");
  expect(s.mode).toBe("plan");
  expect(a.got[a.got.length - 1].params).toMatchObject({ configId: "mode", value: "plan" });
  await s.setMode("ask");
  expect(s.mode).toBe("ask");
  expect(a.got[a.got.length - 1].params).toMatchObject({ configId: "mode", value: "default" });
});

test("plan stays offered and chosen across a new conversation", async () => {
  const { a, s } = setup();
  await s.prepare();
  await s.setMode("plan");
  await s.reset();
  // while the agent starts again, the choice is still shown
  expect(s.modes).toContain("plan");
  expect(s.mode).toBe("plan");
  await tick();
  expect(s.modes).toEqual(["ask", "auto", "plan"]);
  expect(s.mode).toBe("plan");
  expect(a.got.filter((m) => m.method === "session/set_config_option" && m.params.value === "plan")).toHaveLength(2);
});

test("an agent that answers set_config_option with only some options doesn't make the mode vanish", async () => {
  const { s } = setup({ agent: fakeAgent({ partial: true }) });
  await s.prepare();
  await s.setOption("model", "opus");
  expect(s.options.map((o) => o.id)).toContain("mode");
  await s.setMode("plan");
  expect(s.mode).toBe("plan");
  expect(s.modes).toContain("plan");
});

const OPTIONS = [{ optionId: "once", name: "Once", kind: "allow_once" }];
const permission = (a: ReturnType<typeof fakeAgent>) =>
  a.request("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "t" }, options: OPTIONS });
const prompts = (a: ReturnType<typeof fakeAgent>) =>
  a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1");
const update = (a: ReturnType<typeof fakeAgent>, u: object) =>
  a.raw(JSON.stringify({ method: "session/update", params: { sessionId: "s1", update: u } }));

test("two permission questions are asked one after the other, both answered", async () => {
  const open: (() => void)[] = [];
  const { a, s, asked } = setup({ choose: () => new Promise<void>((r) => open.push(r)) });
  await s.prepare();
  const one = permission(a),
    two = permission(a);
  await tick();
  // the second question waits until the first one is answered
  expect(asked).toHaveLength(1);
  open.shift()!();
  await tick();
  expect(asked).toHaveLength(2);
  open.shift()!();
  await tick();
  for (const id of [one, two]) {
    expect(a.replies.find((r) => r.id === id).result.outcome.outcome).toBe("selected");
  }
});

test("stop closes the open question and the waiting one; neither is granted", async () => {
  const signals: AbortSignal[] = [];
  const a = fakeAgent();
  const s = new AgentSession(
    "/ws",
    { changed: () => {} },
    () => a.transport,
    () => "x",
    async () => "",
    () => {},
    () => {},
    {
      buffer: () => null,
      write: async () => {},
      pending: () => [],
      accept: () => {},
      reject: () => [],
      choose: (_t, _a, signal) => new Promise((r) => (signals.push(signal), signal.addEventListener("abort", () => r(0)))),
    },
  );
  const p = s.ask("x");
  await tick();
  const one = permission(a),
    two = permission(a);
  await tick();
  s.cancel();
  await p;
  await tick();
  expect(signals).toHaveLength(1);
  for (const id of [one, two]) {
    expect(a.replies.filter((r) => r.id === id).map((r) => r.result.outcome.outcome)).toEqual(["cancelled"]);
  }
});

test("a mentioned file with unsaved text goes along as it is in the editor", async () => {
  const { a, s } = setup({ buffers: { "a.go": "unsaved" } });
  const p = s.ask("see @a.go");
  await tick();
  a.end();
  await p;
  expect(prompts(a)[0].params.prompt[1].resource.text).toBe("unsaved");
});

test("a mentioned file behind ./ is the open buffer too", async () => {
  const { a, s } = setup({ buffers: { "a.go": "unsaved" } });
  const p = s.ask("see @./a.go");
  await tick();
  a.end();
  await p;
  expect(prompts(a)[0].params.prompt[1].resource.text).toBe("unsaved");
});

test("stop while a mentioned file is read sends no prompt", async () => {
  let release!: (text: string) => void;
  const { a, s, status } = setup({ read: () => new Promise<string>((r) => (release = r)) });
  await s.prepare();
  const p = s.ask("see @a.go");
  await tick();
  s.cancel();
  release("x");
  await p;
  expect(prompts(a)).toHaveLength(0);
  expect(status[status.length - 1]).toBe("idle");
});

test("an agent that ended while idle is replaced for the next question", async () => {
  const { a, s, said, connects, status } = setup();
  await s.prepare();
  a.hangUp();
  await tick();
  const p = s.ask("hi");
  await tick();
  a.end();
  await p;
  expect(connects()).toBe(2);
  expect(said).toEqual([]);
  expect(status[status.length - 1]).toBe("idle");
});

test("an ended agent is replaced without the old context count", async () => {
  const { a, s } = setup();
  const p = s.ask("hi");
  await tick();
  a.end();
  await p;
  expect(s.usage).toEqual({ used: 34200, size: 200000 });
  a.hangUp();
  await tick();
  await s.prepare();
  expect(s.usage).toBeNull();
});

test("the agent leaving plan mode shows, and stays left in the next conversation", async () => {
  const { a, s } = setup();
  await s.prepare();
  await s.setMode("plan");
  update(a, { sessionUpdate: "current_mode_update", currentModeId: "default" });
  await tick();
  expect(s.mode).toBe("ask");
  await s.reset();
  await tick();
  expect(s.mode).toBe("ask");
});

test("the agent leaving plan mode in a config_option_update stays left in the next conversation", async () => {
  const { a, s } = setup();
  await s.prepare();
  await s.setMode("plan");
  update(a, {
    sessionUpdate: "config_option_update",
    configOptions: [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        type: "select",
        currentValue: "default",
        options: [
          { value: "default", name: "Ask" },
          { value: "plan", name: "Plan" },
        ],
      },
    ],
  });
  await tick();
  expect(s.mode).toBe("ask");
  await s.reset();
  await tick();
  expect(s.mode).toBe("ask");
});

test("picking the mode in the options list decides what the next conversation starts with", async () => {
  const { s } = setup();
  await s.prepare();
  await s.setMode("plan");
  await s.setOption("mode", "default");
  expect(s.mode).toBe("ask");
  await s.reset();
  await tick();
  expect(s.mode).toBe("ask");
});

test("the title session is closed after its answer when the agent offers session/close", async () => {
  for (const close of [true, false]) {
    const { a, s } = setup({ agent: fakeAgent({ close }) });
    const q = s.ask("edit story");
    await tick();
    a.end();
    await q;
    await tick();
    expect(s.title).toBe("A short title");
    const closes = a.got.filter((m) => m.method === "session/close").map((m) => m.params.sessionId);
    // the chat session s1 stays open
    expect(closes).toEqual(close ? ["t2"] : []);
  }
});

test("what the title session sends after its answer never renames the conversation", async () => {
  const { a, s } = setup();
  const q = s.ask("edit story");
  await tick();
  a.end();
  await q;
  await tick();
  expect(s.title).toBe("A short title");
  a.raw(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: "t2", update: { sessionUpdate: "session_info_update", title: "Six word title request" } },
    }),
  );
  await tick();
  expect(s.title).toBe("A short title");
});

test("a title the agent sends itself shortly after the answer saves the extra session", async () => {
  const { a, s } = setup();
  s.titleWait = 1000;
  const q = s.ask("edit story");
  await tick();
  a.end();
  await q;
  a.raw(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: "s1", update: { sessionUpdate: "session_info_update", title: "Story edits" } },
    }),
  );
  await tick();
  expect(s.title).toBe("Story edits");
  expect(a.got.filter((m) => m.method === "session/new")).toHaveLength(1);
});

test("a conversation asks for its title once, also when none comes back", async () => {
  const { a, s } = setup({ agent: fakeAgent({ title: "   " }) });
  for (const q of ["one", "two"]) {
    const p = s.ask(q);
    await tick();
    a.end();
    await p;
    await tick();
  }
  expect(a.got.filter((m) => m.method === "session/new")).toHaveLength(2);
  expect(s.title).toBe("");
});

test("pasted images ride with the next question as ACP image blocks, and only when the agent takes them", async () => {
  const { a, s } = setup({ agent: fakeAgent({ image: true }) });
  await s.prepare();
  expect(s.takesImages).toBe(true);
  s.attachImages([{ mimeType: "image/png", data: "iVBORw0KGgo=" }]);
  const p = s.ask("what is wrong here?");
  await tick();
  a.end();
  await p;
  const prompt = a.got.find((m) => m.method === "session/prompt")!.params.prompt;
  expect(prompt[0]).toEqual({ type: "text", text: "what is wrong here?" });
  expect(prompt[1]).toEqual({ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" });
  // the image belongs to that question only
  const second = s.ask("and now?");
  await tick();
  a.end();
  await second;
  const asks = a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1");
  expect(asks[1].params.prompt).toEqual([{ type: "text", text: "and now?" }]);
});

test("an image with no text still asks, with a placeholder the agent can read", async () => {
  const { a, s } = setup({ agent: fakeAgent({ image: true }) });
  s.attachImages([{ mimeType: "image/jpeg", data: "AAAA" }]);
  const p = s.ask("");
  await tick();
  a.end();
  await p;
  const prompt = a.got.find((m) => m.method === "session/prompt")!.params.prompt;
  expect(prompt[0].type).toBe("text");
  expect(prompt[1].type).toBe("image");
});

test("an agent that did not advertise the image capability says so", async () => {
  const { s } = setup({ agent: fakeAgent() });
  await s.prepare();
  expect(s.takesImages).toBe(false);
});

test("an image does not reach an agent that takes none, and the question says so", async () => {
  const { a, s, said } = setup({ agent: fakeAgent() }); // staged before the connect: the agent may change under it
  s.attachImages([{ mimeType: "image/png", data: "iVBORw0KGgo=" }]);
  const p = s.ask("what is this?");
  await tick();
  a.end();
  await p;
  const prompt = a.got.find((m) => m.method === "session/prompt")!.params.prompt;
  expect(prompt).toEqual([{ type: "text", text: "what is this?" }]);
  expect(said.some((t) => t.includes("no images"))).toBe(true);
  // the turn shows what the agent got, not the image it never saw
  expect(s.entries.find((e) => e.kind === "user")).toEqual({ kind: "user", text: "what is this?" });
});

test("an image alone is not asked of an agent that takes none: nothing is sent", async () => {
  const { a, s, said, status } = setup({ agent: fakeAgent() });
  s.attachImages([{ mimeType: "image/jpeg", data: "AAAA" }]);
  await s.ask("");
  expect(a.got.some((m) => m.method === "session/prompt")).toBe(false);
  expect(s.entries).toHaveLength(0);
  expect(status[status.length - 1]).toBe("idle");
  expect(said.some((t) => t.includes("nothing was sent"))).toBe(true);
});

test("a dropped file rides as a resource_link with its path, name, type and size", async () => {
  const { a, s } = setup({ agent: fakeAgent({ image: true }) });
  s.attachFiles([
    { uri: "file:///cfg/attachments/20261212-181500-board.pdf", name: "board.pdf", mimeType: "application/pdf", size: 4021 },
  ]);
  const p = s.ask("read this datasheet");
  await tick();
  a.end();
  await p;
  const prompt = a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1")[0].params.prompt;
  expect(prompt[1]).toEqual({
    type: "resource_link",
    uri: "file:///cfg/attachments/20261212-181500-board.pdf",
    name: "board.pdf",
    mimeType: "application/pdf",
    size: 4021,
  });
  // and it belongs to that question only
  const second = s.ask("thanks");
  await tick();
  a.end();
  await second;
  expect(a.got.filter((m) => m.method === "session/prompt" && m.params.sessionId === "s1")[1].params.prompt).toEqual([
    { type: "text", text: "thanks" },
  ]);
});

async function turn(h: ReturnType<typeof setup>) {
  const p = h.s.ask("run it");
  await tick();
  h.a.end();
  await p;
}

test("shell changes after a turn are listed; files written through the editor are not listed twice", async () => {
  const h = setup({
    agent: fakeAgent({ edit: { path: "/ws/a.txt", text: "new" } }),
    shell: {
      changes: [
        { path: "README.md", status: "M" },
        { path: "a.txt", status: "M" },
        { path: "out.log", status: "A" },
      ],
    },
  });
  await turn(h);
  expect(h.s.shellChanges.map((c) => `${c.status} ${c.path}`)).toEqual(["M README.md", "A out.log"]);
  h.s.shellShow("README.md");
  expect(h.opened).toEqual(["README.md"]);
  h.s.shellKeep("README.md");
  expect(h.s.shellChanges.map((c) => c.path)).toEqual(["out.log"]);
});

test("Undo puts the file back from its snapshot; a file the agent made is deleted only after the user agrees", async () => {
  const h = setup({
    shell: {
      changes: [
        { path: "README.md", status: "M" },
        { path: "out.log", status: "A" },
      ],
    },
  });
  await turn(h);
  await h.s.shellUndo("README.md");
  expect(h.restored).toEqual(["snap1:README.md"]);
  h.picks.push(1); // "Keep"
  await h.s.shellUndo("out.log");
  expect(h.restored).toEqual(["snap1:README.md"]);
  expect(h.s.shellChanges.map((c) => c.path)).toEqual(["out.log"]);
  h.picks.push(0); // "Delete"
  await h.s.shellUndo("out.log");
  expect(h.restored).toEqual(["snap1:README.md", "snap1:out.log"]);
  expect(h.s.shellChanges).toEqual([]);
});

test("outside a git repository the user is told once and no list appears", async () => {
  const h = setup({ shell: { snapshot: "", changes: [{ path: "x", status: "M" }] } });
  await turn(h);
  await turn(h);
  expect(h.s.shellChanges).toEqual([]);
  expect(h.said.filter((t) => t.includes("cannot be reviewed outside a git repository"))).toHaveLength(1);
});

const earlier = {
  id: "old",
  title: "earlier",
  at: 1,
  session: "s1",
  entries: [{ kind: "user" as const, text: "before" }],
};

test("a question in an earlier conversation loads its session and keeps the thread without the replay", async () => {
  const { a, s, said } = setup({ agent: fakeAgent({ load: true }) });
  await s.open(earlier);
  void s.ask("again");
  await tick();
  expect(a.got.map((m) => m.method)).toContain("session/load");
  expect(a.got.map((m) => m.method)).not.toContain("session/new");
  expect(JSON.stringify(s.entries)).not.toContain("replayed");
  expect(s.entries[0]).toMatchObject({ text: "before" });
  expect(said).toEqual([]);
  s.dispose();
});

test("an agent that cannot load the session starts a new one and says so", async () => {
  for (const opts of [{}, { load: true, loadFails: true }]) {
    const { a, s, said } = setup({ agent: fakeAgent(opts) });
    await s.open(earlier);
    void s.ask("again");
    await tick();
    expect(a.got.map((m) => m.method)).toContain("session/new");
    expect(said.join()).toContain("doesn't know the earlier questions");
    s.dispose();
  }
});

test("preparing the agent over an earlier conversation keeps it for the next question", async () => {
  const { a, s } = setup({ agent: fakeAgent({ load: true }) });
  await s.open(earlier);
  await s.prepare();
  void s.ask("again");
  await tick();
  expect(s.entries[0]).toMatchObject({ text: "before" });
  expect(a.got.filter((m) => m.method === "session/new")).toEqual([]);
  s.dispose();
});

import { expect, test } from "vitest";
import { Thread, toMarkdown } from "../thread";

const chunk = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }) as const;

test("chunks in a row become one message", () => {
  const t = new Thread();
  t.user("hi");
  t.apply(chunk("Hel"));
  t.apply(chunk("lo"));
  expect(t.entries).toEqual([
    { kind: "user", text: "hi" },
    { kind: "agent", text: "Hello" },
  ]);
});

test("tool_call_update changes the right call", () => {
  const t = new Thread();
  t.apply({ sessionUpdate: "tool_call", toolCallId: "a", title: "Read a", status: "pending" });
  t.apply({ sessionUpdate: "tool_call", toolCallId: "b", title: "Read b", status: "pending" });
  t.apply({ sessionUpdate: "tool_call_update", toolCallId: "b", status: "completed" });
  const st = t.entries.map((e) => (e.kind === "tool" ? [e.call.title, e.call.status] : []));
  expect(st).toEqual([
    ["Read a", "pending"],
    ["Read b", "completed"],
  ]);
});

test("a text chunk after a tool call starts a new message", () => {
  const t = new Thread();
  t.apply(chunk("one"));
  t.apply({ sessionUpdate: "tool_call", toolCallId: "a", title: "T" });
  t.apply(chunk("two"));
  expect(t.entries.map((e) => e.kind)).toEqual(["agent", "tool", "agent"]);
});

test("toMarkdown shows the tool status and keeps code blocks", () => {
  const t = new Thread();
  t.user("fix it");
  t.apply(chunk("Try:\n\n```go\nfunc a() {}\n```"));
  t.apply({ sessionUpdate: "tool_call", toolCallId: "a", title: "Edit a.go", status: "failed" });
  const md = toMarkdown(t);
  expect(md).toContain("## You\n\nfix it");
  expect(md).toContain("```go\nfunc a() {}\n```");
  expect(md).toContain("\u{f00d} Edit a.go");
});

test("a null status keeps the old one, an image chunk adds nothing, a multi-line title stays one line", () => {
  const t = new Thread();
  t.apply({ sessionUpdate: "tool_call", toolCallId: "a", title: "x\n```y", status: "in_progress" });
  t.apply({ sessionUpdate: "tool_call_update", toolCallId: "a", status: null as never });
  t.apply({ sessionUpdate: "agent_message_chunk", content: { type: "image" } as never });
  expect(t.entries).toHaveLength(1);
  expect(toMarkdown(t)).not.toContain("`");
  expect(toMarkdown(t)).not.toContain("\n");
  expect(toMarkdown(t).startsWith("\u{f021}")).toBe(true);
});

test("a plan updates in place within its question, a later question gets its own", () => {
  const t = new Thread();
  const plan = (content: string) => ({ sessionUpdate: "plan", entries: [{ content, status: "pending" }] });
  t.user("one");
  t.apply(plan("A"));
  t.apply(plan("A2"));
  t.user("two");
  t.apply(plan("B"));
  expect(t.entries.map((e) => (e.kind === "plan" ? e.items[0].content : e.kind))).toEqual(["user", "A2", "user", "B"]);
});

// A row that shows an older entry is not drawn again while the answer grows: only the last entry is a new object.
test("a chunk or a tool update replaces its entry and leaves the others alone", () => {
  const t = new Thread();
  t.user("hi");
  t.apply({ sessionUpdate: "tool_call", toolCallId: "1", title: "Read a", status: "pending" } as never);
  t.apply(chunk("Hel"));
  const [user, tool, text] = t.entries;
  t.apply(chunk("lo"));
  t.apply({ sessionUpdate: "tool_call_update", toolCallId: "1", status: "completed" } as never);
  expect(t.entries[0]).toBe(user);
  expect(t.entries[2]).not.toBe(text);
  expect(text).toEqual({ kind: "agent", text: "Hel" });
  expect(t.entries[1]).not.toBe(tool);
  expect(tool).toMatchObject({ call: { status: "pending" } });
  expect(t.entries[1]).toMatchObject({ call: { status: "completed", title: "Read a" } });
});

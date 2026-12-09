import { expect, test } from "vitest";
import { segments } from "./AgentPanel";
import { agentName } from "./commands/agent";

test("segments: text and code blocks, also a block that is still streaming", () => {
  expect(segments("Try:\n\n```go\nfunc a() {}\n```\nDone")).toEqual([
    { code: false, lang: "", body: "Try:\n\n" },
    { code: true, lang: "go", body: "func a() {}" },
    { code: false, lang: "", body: "\nDone" },
  ]);
  // the closing fence has not arrived yet
  expect(segments("```ts\nconst a = 1")).toEqual([{ code: true, lang: "ts", body: "const a = 1" }]);
  expect(segments("plain")).toEqual([{ code: false, lang: "", body: "plain" }]);
});

test("agentName: a preset by its name, else the command's first word", () => {
  expect(agentName("opencode acp")).toBe("OpenCode");
  expect(agentName("my-agent --acp")).toBe("my-agent");
});

test("turns: one per question, tool calls before the text, indexes kept", async () => {
  const { turns } = await import("./AgentPanel");
  const t = turns([
    { kind: "user", text: "a" },
    { kind: "agent", text: "x" },
    { kind: "tool", call: { toolCallId: "1" } },
    { kind: "user", text: "b" },
  ]);
  expect(t.map((x) => x.map((i) => i.n))).toEqual([[0, 2, 1], [3]]);
});

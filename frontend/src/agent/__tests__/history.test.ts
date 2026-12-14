import { expect, test } from "vitest";
import { loadHistory, saveConversation } from "../history";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test("a conversation is kept under its first question, newest first, one entry per id", () => {
  const s = mem();
  saveConversation("/ws", "1", [{ kind: "user", text: "first\nmore" }], s);
  saveConversation("/ws", "2", [{ kind: "user", text: "second" }], s);
  saveConversation(
    "/ws",
    "1",
    [
      { kind: "user", text: "first\nmore" },
      { kind: "agent", text: "hi" },
    ],
    s,
  );
  const h = loadHistory("/ws", s);
  expect(h.map((x) => x.id)).toEqual(["1", "2"]);
  expect(h[0].title).toBe("first");
  expect(h[0].entries).toHaveLength(2);
  expect(loadHistory("/other", s)).toEqual([]);
});

test("a thread without a question is not kept, damaged storage reads as empty", () => {
  const s = mem();
  saveConversation("/ws", "1", [{ kind: "agent", text: "hi" }], s);
  expect(loadHistory("/ws", s)).toEqual([]);
  s.setItem("ayaz.agentHistory:/ws", "{oops");
  expect(loadHistory("/ws", s)).toEqual([]);
});

test("only the newest 30 stay", () => {
  const s = mem();
  for (let i = 0; i < 35; i++) {
    saveConversation("/ws", String(i), [{ kind: "user", text: `q${i}` }], s);
  }
  expect(loadHistory("/ws", s)).toHaveLength(30);
});

test("a title written for the conversation replaces the first question", () => {
  const s = mem();
  saveConversation("/ws", "1", [{ kind: "user", text: "edit story" }], s, "Capitalise two words in story.txt");
  expect(loadHistory("/ws", s)[0].title).toBe("Capitalise two words in story.txt");
});

test("when storage is full the images go and the file chips stay", () => {
  const m = new Map<string, string>();
  const full = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > 300) {
        throw new Error("quota");
      }
      m.set(k, v);
    },
  };
  saveConversation(
    "/ws",
    "1",
    [
      {
        kind: "user",
        text: "read the board",
        images: [{ mimeType: "image/png", data: "x".repeat(400) }],
        files: [{ uri: "file:///a.pdf", name: "a.pdf" }],
      },
    ],
    full,
  );
  const kept = loadHistory("/ws", full);
  expect(kept).toHaveLength(1);
  expect(kept[0].entries[0]).toEqual({ kind: "user", text: "read the board", files: [{ uri: "file:///a.pdf", name: "a.pdf" }] });
});

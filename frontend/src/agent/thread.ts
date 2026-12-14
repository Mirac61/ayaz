import type { SessionUpdate, ToolCall, ToolStatus } from "./acp";

export type SentFile = { uri: string; name: string; mimeType?: string; size?: number };

export type Entry =
  | { kind: "user"; text: string; images?: { mimeType: string; data: string }[]; files?: SentFile[] }
  | { kind: "agent"; text: string }
  | { kind: "thought"; text: string }
  | { kind: "tool"; call: ToolCall }
  | { kind: "plan"; items: { content: string; status: string }[] };

export class Thread {
  entries: Entry[] = [];

  user(
    text: string,
    images?: readonly { mimeType: string; data: string }[],
    files?: readonly { uri: string; name: string; mimeType?: string; size?: number }[],
  ): Entry {
    const e: Entry = { kind: "user", text };
    if (images?.length) {
      e.images = [...images];
    }
    if (files?.length) {
      e.files = [...files];
    }
    this.entries.push(e);
    return e;
  }

  // Chunks of one kind in a row grow one entry; anything else in between starts a new one.
  apply(u: SessionUpdate) {
    const last = this.entries[this.entries.length - 1];
    if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
      const kind = u.sessionUpdate === "agent_message_chunk" ? "agent" : "thought";
      const text = (u as { content: { type: string; text?: string } }).content.text ?? "";
      if (!text) {
        return; // an image or other block: nothing to show
      }
      if (last?.kind === kind) {
        // A new object, so a row that shows an older entry can tell it did not change.
        this.entries[this.entries.length - 1] = { kind, text: last.text + text };
      } else {
        this.entries.push({ kind, text });
      }
    } else if (u.sessionUpdate === "tool_call") {
      this.entries.push({ kind: "tool", call: { ...(u as ToolCall) } });
    } else if (u.sessionUpdate === "tool_call_update") {
      const t = u as ToolCall;
      const at = this.entries.findIndex((x) => x.kind === "tool" && x.call.toolCallId === t.toolCallId);
      const e = this.entries[at];
      if (e?.kind === "tool") {
        this.entries[at] = {
          kind: "tool",
          call: { ...e.call, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v != null)) },
        };
      }
    } else if (u.sessionUpdate === "plan") {
      const items = (u as { entries: { content: string; status: string }[] }).entries;
      // a plan of an earlier question stays where it was
      let at = this.entries.length - 1;
      while (at >= 0 && this.entries[at].kind !== "plan" && this.entries[at].kind !== "user") {
        at--;
      }
      if (this.entries[at]?.kind === "plan") {
        this.entries[at] = { kind: "plan", items };
      } else {
        this.entries.push({ kind: "plan", items });
      }
    }
  }
}

const GLYPH: Record<ToolStatus, string> = {
  pending: "\u{f111}",
  in_progress: "\u{f021}",
  completed: "\u{f00c}",
  failed: "\u{f00d}",
};

export function toMarkdown(t: Thread): string {
  return t.entries
    .map((e) => {
      switch (e.kind) {
        case "user":
          return `## You\n\n${e.text}`;
        case "agent":
          return e.text;
        case "thought":
          return e.text
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n");
        case "tool":
          return `${GLYPH[e.call.status ?? "pending"]} ${(e.call.title ?? e.call.kind ?? "tool").replace(/\s+/g, " ").replace(/`/g, "'")}`;
        case "plan":
          return e.items.map((i) => `- [${i.status === "completed" ? "x" : " "}] ${i.content}`).join("\n");
      }
    })
    .join("\n\n");
}

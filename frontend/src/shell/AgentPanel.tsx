import { useEffect, useRef, useState, type RefObject } from "react";
import type { ToolStatus } from "../agent/acp";
import type { Entry } from "../agent/thread";
import type { AgentStatus } from "./agent";

const GLYPH: Record<ToolStatus, string> = {
  pending: "\u{f111}",
  in_progress: "\u{f021}",
  completed: "\u{f00c}",
  failed: "\u{f00d}",
};

// The agent's words with their code blocks: ```lang … ``` becomes a block, the rest stays text.
export function segments(text: string): { code: boolean; lang: string; body: string }[] {
  const out: { code: boolean; lang: string; body: string }[] = [];
  const re = /```([\w+-]*)\n([\s\S]*?)(```|$)/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) {
      out.push({ code: false, lang: "", body: text.slice(at, m.index) });
    }
    out.push({ code: true, lang: m[1], body: m[2].replace(/\n$/, "") });
    at = m.index + m[0].length;
  }
  if (at < text.length) {
    out.push({ code: false, lang: "", body: text.slice(at) });
  }
  return out;
}

function Row({ e }: { e: Entry }) {
  switch (e.kind) {
    case "user":
      return <div className="agent-msg user">{e.text}</div>;
    case "thought":
      return <div className="agent-msg thought">{e.text}</div>;
    case "tool":
      return (
        <div className={`agent-tool ${e.call.status ?? "pending"}`}>
          <span className="agent-tool-glyph">{GLYPH[e.call.status ?? "pending"]}</span>
          <span className="agent-tool-title">{e.call.title ?? e.call.kind ?? "tool"}</span>
        </div>
      );
    case "plan":
      return (
        <ul className="agent-plan">
          {e.items.map((i, n) => (
            <li key={n} className={i.status}>
              {i.content}
            </li>
          ))}
        </ul>
      );
    default:
      return (
        <div className="agent-msg">
          {segments(e.text).map((s, n) =>
            s.code ? (
              <pre key={n} className="agent-code" data-lang={s.lang || undefined}>
                {s.body}
              </pre>
            ) : (
              <p key={n}>{s.body.trim()}</p>
            ),
          )}
        </div>
      );
  }
}

// The agent beside the code, like Zed's: the conversation on top, the question below. Enter sends, Shift+Enter breaks the
// line, Esc goes back to the code.
export function AgentPanel(props: {
  entries: readonly Entry[];
  status: AgentStatus;
  agent: string;
  input: RefObject<HTMLTextAreaElement | null>;
  onAsk(text: string): void;
  onStop(): void;
  onNew(): void;
  onSelect(): void;
  onClose(): void;
  onBack(): void;
}) {
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const working = props.status === "working";
  // follow the answer while it grows, unless the reader scrolled up
  const stick = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  });
  const send = () => {
    const t = text.trim();
    if (t && !working) {
      stick.current = true;
      props.onAsk(t);
      setText("");
    }
  };
  return (
    <aside className="agent-panel" aria-label="Agent">
      <header className="agent-head">
        <button type="button" className="agent-name" title="Choose the agent (<Space>Ia)" tabIndex={-1} onClick={props.onSelect}>
          {props.agent}
        </button>
        {props.status !== "idle" && <span className={`agent-state ${props.status}`}>{props.status}</span>}
        <span className="agent-tools">
          <button type="button" title="New conversation (<Space>In)" tabIndex={-1} onClick={props.onNew}>
            {""}
          </button>
          <button type="button" title="Close (<Space>It)" tabIndex={-1} onClick={props.onClose}>
            {""}
          </button>
        </span>
      </header>
      <div
        className="agent-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {props.entries.length === 0 ? (
          <div className="agent-empty">
            <p>Ask about the file you are in, or select code first.</p>
            <p className="agent-hint">Enter sends · Shift+Enter breaks the line · Esc goes back to the code</p>
          </div>
        ) : (
          props.entries.map((e, n) => <Row key={n} e={e} />)
        )}
      </div>
      <div className="agent-ask">
        <textarea
          ref={props.input}
          rows={3}
          value={text}
          placeholder={working ? "The agent is answering…" : "Ask the agent"}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              props.onBack();
            }
          }}
        />
        {working && (
          <button type="button" className="agent-stop" tabIndex={-1} onClick={props.onStop}>
            Stop
          </button>
        )}
      </div>
    </aside>
  );
}

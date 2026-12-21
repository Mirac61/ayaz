import { Check, Circle, Copy, FileText, Loader, Pencil, Search, Terminal, X } from "lucide-react";
import { memo, useEffect, useState, type ReactNode } from "react";
import type { ToolStatus } from "../agent/acp";
import type { Entry } from "../agent/thread";
import { Code } from "./agentCode";
import { segments } from "./agentMarkdown";
import { Blocks } from "./agentMarkdownView";

const KIND: Record<string, ReactNode> = {
  read: <FileText />,
  edit: <Pencil />,
  execute: <Terminal />,
  search: <Search />,
};

const STATE: Record<ToolStatus, ReactNode> = {
  pending: <Circle />,
  in_progress: <Loader />,
  completed: <Check />,
  failed: <X />,
};

// An image the user sent: a thumbnail aligned with the question, a click opens it large, Esc or a click closes it.
function SentImage({ mimeType, data }: { mimeType: string; data: string }) {
  const [open, setOpen] = useState(false);
  const url = `data:${mimeType};base64,${data}`;
  useEffect(() => {
    if (!open) {
      return;
    }
    // capture: the workbench's keymap must not eat Esc or the panel's own keys
    const off = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", off, true);
    return () => document.removeEventListener("keydown", off, true);
  }, [open]);
  return (
    <>
      <button
        type="button"
        className="agent-sent-image"
        title="Open the image"
        aria-label="Open the image"
        tabIndex={-1}
        onClick={() => setOpen(true)}
      >
        <img src={url} alt="pasted" />
      </button>
      {open && (
        <div className="agent-image-view" role="dialog" aria-label="The image" onClick={() => setOpen(false)}>
          <img src={url} alt="pasted" />
        </div>
      )}
    </>
  );
}

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="agent-actions">
      <button
        type="button"
        title="Copy the answer"
        aria-label="Copy the answer"
        tabIndex={-1}
        onClick={() => {
          const write = navigator.clipboard?.writeText(text);
          if (!write) {
            return; // no clipboard here (not a secure context): no false check mark
          }
          void write.then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            },
            () => {},
          );
        }}
      >
        {copied ? <Check /> : <Copy />}
      </button>
    </div>
  );
}

// Entries are replaced, never changed in place (Thread.apply), so a finished row is not drawn again while the answer streams.
export const Row = memo(function Row({ e, done }: { e: Entry; done: boolean }) {
  switch (e.kind) {
    case "user":
      // code the user pasted between ``` fences is drawn like code in an answer
      return (
        <div className="agent-user">
          {e.images?.map((im, n) => (
            <SentImage key={n} mimeType={im.mimeType} data={im.data} />
          ))}
          {e.files?.map((f, n) => (
            <span key={n} className="agent-file-chip" title={f.uri}>
              <FileText />
              <span>{f.name}</span>
            </span>
          ))}
          {segments(e.text).map((s, n) =>
            s.code ? <Code key={n} lang={s.lang} body={s.body} /> : <span key={n}>{s.body.trim()}</span>,
          )}
        </div>
      );
    case "thought":
      return <div className="agent-thought">{e.text}</div>;
    case "tool": {
      const status = e.call.status ?? "pending";
      return (
        <div className={`agent-tool ${status}`}>
          <span className="agent-tool-kind">{KIND[e.call.kind ?? ""] ?? <Terminal />}</span>
          <span className="agent-tool-title">{e.call.title ?? e.call.kind ?? "tool"}</span>
          <span className="agent-tool-state">{STATE[status]}</span>
        </div>
      );
    }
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
        <div className="agent-text">
          {segments(e.text).map((s, n) =>
            s.code ? <Code key={n} lang={s.lang} body={s.body} /> : <Blocks key={n} text={s.body.trim()} />,
          )}
          {done && <CopyText text={e.text} />}
        </div>
      );
  }
});

import { ArrowUp, Check, ChevronDown, FileText, History, Plus, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AgentCommand, ConfigOption } from "../agent/acp";
import type { Entry, SentFile } from "../agent/thread";
import { backend } from "../core/backend";
import { IconButton } from "../ui/ui";
import { highlight, type Item } from "./Picker";
import { Handle } from "./parts";
import { Glyph } from "./Tree";
import { fileUri, type AgentStatus } from "./agent";
import { base64, imageMime, linkedFile } from "./agentAttachments";
import { turns } from "./agentMarkdown";
import { Row } from "./agentMessages";

export { Code } from "./agentCode";
export { linkedFile } from "./agentAttachments";
export { blocks, inline, segments, turns, type Block, type ListItem, type Token } from "./agentMarkdown";
export { Blocks } from "./agentMarkdownView";

interface MenuItem {
  value: string;
  label: string;
  hint?: string;
  now: boolean;
  // a mode's colour: auto is warm (it acts alone), plan is cool (nothing changes)
  tone?: string;
}

const MODE_HINTS: Record<string, string> = { ask: "asks first", auto: "no questions", plan: "plan only" };

const WIDTH_KEY = "ayaz.agentWidth";
export const AGENT_W = 380;
export const clampAgent = (w: number) => (Number.isFinite(w) ? Math.round(Math.min(720, Math.max(340, w))) : AGENT_W);

// The panel's width, dragged by its left edge, reset by a double click, remembered like the sidebar's.
function useAgentWidth(): [number, (w: number) => void] {
  const [w, setW] = useState(() => {
    try {
      return clampAgent(Number(localStorage.getItem(WIDTH_KEY)) || AGENT_W);
    } catch {
      return AGENT_W;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(w));
    } catch {
      /* a convenience */
    }
  }, [w]);
  return [w, setW];
}

// Draws its children again when the agent changes: a streamed chunk redraws the panel, not the workbench around it.
export function AgentLive({ agent, children }: { agent: { subscribe(fn: () => void): () => void }; children: () => ReactNode }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const off = agent.subscribe(tick);
    // a change between the first draw and the subscription
    tick();
    return off;
  }, [agent]);
  return <>{children()}</>;
}

// The agent beside the code, like Zed's: a quiet transcript on top, the question below. Enter sends, Shift+Enter breaks
// the line, Esc goes back to the code.
const LONG_LIST = 8;

// 34200 → "34k", 1000000 → "1M"
const tokens = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

export function AgentPanel(props: {
  entries: readonly Entry[];
  status: AgentStatus;
  agent: string;
  // the workspace the panel belongs to: a native drop names it, so it only lands in this window's panel
  ws: string;
  // the agent's own choices: model, effort, mode
  options: readonly ConfigOption[];
  usage?: { used: number; size: number } | null;
  onSet(id: string, value: string): void;
  // a long list (OpenCode has dozens of models) is searched in the picker
  onOption(id: string): void;
  // the file and line the answer will be about, "" when there is none
  looking: string;
  input: RefObject<HTMLTextAreaElement | null>;
  onAsk(text: string, images: readonly { mimeType: string; data: string }[], files: readonly SentFile[]): void;
  // the agent takes images in a prompt (its initialize answer said so)
  canImage: boolean;
  onStop(): void;
  onNew(): void;
  onSelect(): void;
  onHistory(): void;
  onClose(): void;
  onBack(): void;
  // files whose name matches what follows an @ in the question
  find(query: string): Promise<Item[]>;
  // the agent's own commands and skills, listed after a / at the start of the question
  commands: readonly AgentCommand[];
  // the editor's selection ("3 lines") the question will carry, and a way to drop it
  selected: string;
  onClearSelection(): void;
  // files the agent changed that wait for a decision
  changed: string[];
  // files its shell commands changed (against the working tree before the turn): open the diff, keep, or put back
  shellChanged: readonly { path: string; status: string }[];
  onShellOpen(path: string): void;
  onShellKeep(path: string): void;
  onShellUndo(path: string): void;
  // the conversation's title as the agent wrote it ("" before it has one), and how the user chose to ask
  heading: string;
  mode: string;
  modes: string[];
  onMode(m: string): void;
  onKeep(): void;
  onUndo(): void;
}) {
  const [text, setText] = useState("");
  // images pasted into the field, sent with the question
  const [images, setImages] = useState<{ mimeType: string; data: string }[]>([]);
  // other files (a PDF, a log) dropped or pasted: kept under <config>/attachments and sent as a link
  const [files, setFiles] = useState<SentFile[]>([]);
  const [attachError, setAttachError] = useState("");
  // a file is over the panel: the whole panel takes a drop, not only the field
  const [dropping, setDropping] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // @name at the end of the question: a short list of matching files above the field, like fzf
  const mention = /(?:^|\s)@(\S*)$/.exec(text)?.[1];
  const [hits, setHits] = useState<Item[]>([]);
  const [cur, setCur] = useState(0);
  const [hidden, setHidden] = useState(false);
  // a small list of choices above the foot (mode, model, effort), closed by a pick, Esc or a click elsewhere
  const [menu, setMenu] = useState<{ items: MenuItem[]; pick(value: string): void } | null>(null);
  const openMenu = (items: MenuItem[], pick: (value: string) => void) => setMenu(menu ? null : { items, pick });
  useEffect(() => {
    if (!menu) {
      return;
    }
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.(".agent-menu, .agent-name")) {
        setMenu(null);
      }
    };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", off);
    };
  }, [menu]);
  useEffect(() => {
    let stale = false;
    if (mention === undefined) {
      setHits([]);
    } else {
      void props.find(mention).then((h) => {
        if (!stale) {
          setHits(h);
          setCur(0);
        }
      });
    }
    return () => {
      stale = true;
    };
  }, [mention]);
  const slash = /^\/(\S*)$/.exec(text)?.[1];
  const cmdHits: Item[] =
    slash === undefined
      ? []
      : props.commands
          .filter((c) => c.name.toLowerCase().includes(slash.toLowerCase()))
          .sort((a, b) => Number(b.name.startsWith(slash)) - Number(a.name.startsWith(slash)))
          .map((c) => {
            const at = c.name.toLowerCase().indexOf(slash.toLowerCase());
            return {
              label: `/${c.name}`,
              positions: Array.from({ length: slash.length }, (_, i) => at + 1 + i),
              hint: c.hint ? `${c.hint}  ${c.description}` : c.description,
            };
          });
  const shown = slash !== undefined ? cmdHits : mention !== undefined ? hits : [];
  const listing = !hidden && shown.length > 0;
  // A narrowed list starts at its first row; keeping the old cursor would point past it with nothing highlighted.
  useEffect(() => {
    setCur(0);
  }, [slash]);
  const accept = (path: string) => {
    setText((t) => (slash !== undefined ? `${path} ` : t.replace(/@\S*$/, `@${path} `)));
    setHidden(false);
  };
  const [width, setWidth] = useAgentWidth();
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const w = root.current?.closest<HTMLElement>(".workbench");
    w?.style.setProperty("--agent-w", `${width}px`);
    return () => {
      w?.style.removeProperty("--agent-w");
    };
  }, [width]);
  const working = props.status === "working";
  const lastAgent = props.entries.reduce((at, e, n) => (e.kind === "agent" ? n : at), -1);
  const first = props.entries.find((e) => e.kind === "user");
  const title = props.heading || (first?.kind === "user" ? first.text.split("\n")[0] : "New conversation");
  // follow the answer while it grows, unless the reader scrolled up
  const stick = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  });
  // the field grows with the text, up to a few lines
  useEffect(() => {
    const el = props.input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }
  }, [text, props.input]);
  const send = () => {
    const t = text.trim();
    if ((t || images.length || files.length) && !working) {
      stick.current = true;
      props.onAsk(t, images, files);
      setText("");
      setImages([]);
      setFiles([]);
      setAttachError("");
    }
  };
  // A dropped or pasted file: an image goes as itself, anything else is kept under <config>/attachments and linked.
  // A Finder drop never reaches the DOM: Wails hands it to Go, which sends the paths (the file tree works the same).
  // An image becomes an image block like a paste (so it shows and opens); anything else rides as a link.
  useEffect(
    () =>
      backend.onAgentDropped(props.ws, (paths) => {
        void (async () => {
          for (const p of paths) {
            const mime = imageMime(p);
            if (!mime) {
              setFiles((l) => [...l, linkedFile(p)]);
              continue;
            }
            if (!props.canImage) {
              setAttachError(`${props.agent} takes no images in a question`);
              continue;
            }
            try {
              const data = await backend.readBase64(p);
              setImages((l) => [...l, { mimeType: mime, data }]);
            } catch (e) {
              setAttachError(`Not attached: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
        })();
      }),
    [props.canImage, props.agent, props.ws],
  );
  const addFiles = async (list: readonly File[]) => {
    for (const f of list) {
      try {
        if (f.type.startsWith("image/")) {
          if (!props.canImage) {
            setAttachError(`${props.agent} takes no images in a question`);
            continue;
          }
          const data = await base64(f);
          setImages((l) => [...l, { mimeType: f.type, data }]);
          continue;
        }
        const path = await backend.attachment(f.name || "file", f);
        setFiles((l) => [
          ...l,
          {
            uri: fileUri("", path),
            name: f.name || path.slice(path.lastIndexOf("/") + 1),
            ...(f.type && { mimeType: f.type }),
            ...(f.size && { size: f.size }),
          },
        ]);
      } catch (e) {
        setAttachError(`Not attached: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };
  return (
    <aside
      ref={root}
      className={`agent-panel${dropping ? " dropping" : ""}`}
      aria-label="Agent"
      style={{ "--agent-w": `${width}px` } as React.CSSProperties}
      // Wails reports a Finder drop only on data-file-drop-target elements; Go sees data-drop-agent and sends the paths.
      data-file-drop-target=""
      data-drop-agent={props.ws}
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes("Files")) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => {
        // a drag over a child leaves the panel too: only clear when the pointer really left it
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
          setDropping(false);
        }
      }}
      onDrop={(e) => {
        const list = [...e.dataTransfer.files];
        setDropping(false);
        if (!list.length) {
          return;
        }
        e.preventDefault();
        void addFiles(list);
      }}
      onDoubleClick={(e) => (e.target as HTMLElement).classList.contains("resize") && setWidth(AGENT_W)}
    >
      <Handle
        dir="row"
        style={{ left: 0, top: 0, bottom: 0 }}
        onDrag={(e) => {
          const box = (e.currentTarget as HTMLElement).closest(".agent-panel")!.getBoundingClientRect();
          setWidth(clampAgent(box.right - e.clientX));
        }}
      />
      <header className="agent-head">
        <span className="agent-title">{title}</span>
        {props.usage && (
          <span
            className={`agent-state ${props.usage.used / props.usage.size >= 0.9 ? "bad" : props.usage.used / props.usage.size >= 0.7 ? "warn" : ""}`}
            title={`Context: ${props.usage.used} of ${props.usage.size} tokens`}
          >
            {tokens(props.usage.used)} / {tokens(props.usage.size)}
          </span>
        )}
        {props.status === "working" && <span className="agent-state">working…</span>}
        {(props.status === "error" || props.status === "missing") && <span className="agent-state bad">{props.status}</span>}
        <span className="sidebar-tools">
          <IconButton icon={<History />} label="Earlier conversations (<Space>Ih)" onPress={props.onHistory} />
          <IconButton icon={<Plus />} label="New conversation (<Space>In)" onPress={props.onNew} />
          <IconButton icon={<X />} label="Close (<Space>It)" onPress={props.onClose} />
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
            <p>Ask about the code you are looking at.</p>
            <div className="agent-empty-row">
              <span>Ask</span>
              <kbd>{"<Space>I"}</kbd>
            </div>
            <div className="agent-empty-row">
              <span>Choose the agent</span>
              <kbd>{"<Space>Ia"}</kbd>
            </div>
            <div className="agent-empty-row">
              <span>Hide the panel</span>
              <kbd>{"<Space>It"}</kbd>
            </div>
          </div>
        ) : (
          turns(props.entries).map((t, i) => (
            <section key={i} className="agent-turn">
              {t.map(({ e, n }) => (
                <Row key={n} e={e} done={!working && n === lastAgent} />
              ))}
            </section>
          ))
        )}
      </div>
      <div className="agent-composer">
        {props.shellChanged.length > 0 && (
          <div className="agent-shell" role="group" aria-label="Changed by the agent">
            <div className="agent-shell-head">Changed by the agent</div>
            {props.shellChanged.map((c) => (
              <div key={c.path} className="agent-selected agent-changed">
                <button
                  type="button"
                  className="agent-shell-file"
                  title={`Show the change to ${c.path}`}
                  tabIndex={-1}
                  onClick={() => props.onShellOpen(c.path)}
                >
                  <span className="agent-shell-status">{c.status}</span>
                  {c.path}
                </button>
                <button
                  type="button"
                  title="Keep the change"
                  aria-label={`Keep ${c.path}`}
                  tabIndex={-1}
                  onClick={() => props.onShellKeep(c.path)}
                >
                  <Check />
                </button>
                <button
                  type="button"
                  title="Put the file back"
                  aria-label={`Put ${c.path} back`}
                  tabIndex={-1}
                  onClick={() => props.onShellUndo(c.path)}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        )}
        {props.changed.length > 0 && (
          <div className="agent-selected agent-changed">
            <span>{props.changed.length === 1 ? props.changed[0] : `${props.changed.length} files`}</span>
            <span>changed</span>
            <button
              type="button"
              className="agent-name"
              title="Keep the changes, :w saves them (<Space>Iy)"
              aria-label="Keep the changes"
              tabIndex={-1}
              onClick={props.onKeep}
            >
              <Check />
            </button>
            <button
              type="button"
              className="agent-name"
              title="Put the files back (<Space>Il)"
              aria-label="Put the files back"
              tabIndex={-1}
              onClick={props.onUndo}
            >
              <X />
            </button>
          </div>
        )}
        {props.selected && (
          <div className="agent-selected">
            <span>{props.looking.split(":")[0]}</span>
            <span>{props.selected} selected</span>
            <button
              type="button"
              title="Leave the selection out"
              aria-label="Leave the selection out"
              tabIndex={-1}
              onClick={props.onClearSelection}
            >
              <X />
            </button>
          </div>
        )}
        {menu && (
          <ul className="picker agent-mentions agent-menu" role="listbox">
            {menu.items.map((it) => (
              <li
                key={it.value}
                role="option"
                aria-selected={it.now}
                className={`picker-item ${it.now ? "now" : ""} ${it.tone ?? ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setMenu(null);
                  menu.pick(it.value);
                }}
              >
                <span className="picker-label">{it.label}</span>
                {it.hint && <span className="picker-hint">{it.hint}</span>}
                {it.now && <Check className="agent-menu-now" />}
              </li>
            ))}
          </ul>
        )}
        {listing && (
          <ul className="picker agent-mentions" role="listbox">
            {shown.map((it, n) => (
              <li
                key={it.label}
                role="option"
                aria-selected={n === cur}
                className={n === cur && shown.length > 1 ? "picker-item cursor" : "picker-item"}
                ref={(el) => {
                  if (n === cur) {
                    el?.scrollIntoView({ block: "nearest" });
                  }
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(it.label);
                }}
              >
                {it.icon && <Glyph icon={it.icon} />}
                <span className="picker-label split">{highlight(it)}</span>
                {it.hint && <span className="picker-hint">{it.hint}</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="agent-box">
          {(images.length > 0 || files.length > 0) && (
            <div className="agent-images">
              {images.map((im, n) => (
                <span key={`i${n}`} className="agent-image-chip">
                  <img src={`data:${im.mimeType};base64,${im.data}`} alt="pasted" />
                  <button
                    type="button"
                    title="Drop the image"
                    aria-label="Drop the image"
                    tabIndex={-1}
                    onClick={() => setImages((l) => l.filter((_, i) => i !== n))}
                  >
                    <X />
                  </button>
                </span>
              ))}
              {files.map((f, n) => (
                <span key={`f${n}`} className="agent-file-chip" title={f.uri}>
                  <FileText />
                  <span>{f.name}</span>
                  <button
                    type="button"
                    title="Drop the file"
                    aria-label="Drop the file"
                    tabIndex={-1}
                    onClick={() => setFiles((l) => l.filter((_, i) => i !== n))}
                  >
                    <X />
                  </button>
                </span>
              ))}
            </div>
          )}
          {attachError && <p className="agent-attach-error">{attachError}</p>}
          <textarea
            ref={props.input}
            rows={2}
            value={text}
            placeholder={working ? "Answering…" : "Ask about your code, Enter sends"}
            spellCheck={false}
            onPaste={(e) => {
              // a pasted image or file goes to the agent, not into the text; plain text pastes fall through
              const list = [...(e.clipboardData?.items ?? [])]
                .filter((i) => i.kind === "file")
                .map((i) => i.getAsFile())
                .filter((f): f is File => !!f);
              if (!list.length) {
                return;
              }
              e.preventDefault();
              void addFiles(list);
            }}
            onChange={(e) => {
              setText(e.target.value);
              setHidden(false);
            }}
            onKeyDown={(e) => {
              if (listing && (e.key === "ArrowDown" || e.key === "ArrowUp" || (e.ctrlKey && (e.key === "n" || e.key === "p")))) {
                e.preventDefault();
                const down = e.key === "ArrowDown" || e.key === "n";
                setCur((c) => (c + (down ? 1 : shown.length - 1)) % shown.length);
              } else if (listing && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
                if (e.nativeEvent.isComposing) {
                  return; // the IME is still composing; Enter belongs to it
                }
                e.preventDefault();
                accept(shown[Math.min(cur, shown.length - 1)].label);
              } else if (listing && e.key === "Escape") {
                setHidden(true);
              } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              } else if (e.key === "Escape") {
                props.onBack();
              }
            }}
          />
          <div className="agent-box-foot">
            <span className="agent-looking" title="What the question is about">
              {props.looking}
            </span>
            <button
              type="button"
              className={`agent-name mode-${props.mode}`}
              title="Ask, Auto (no questions, edits still wait for review) or Plan (<Space>Ie)"
              tabIndex={-1}
              onClick={() =>
                openMenu(
                  props.modes.map((m) => ({
                    value: m,
                    label: m[0].toUpperCase() + m.slice(1),
                    hint: MODE_HINTS[m],
                    now: m === props.mode,
                    tone: `mode-${m}`,
                  })),
                  props.onMode,
                )
              }
            >
              {props.mode[0].toUpperCase() + props.mode.slice(1)}
              <ChevronDown />
            </button>
            <button
              type="button"
              className="agent-name"
              title="Choose the agent (<Space>Ia)"
              tabIndex={-1}
              onClick={props.onSelect}
            >
              {props.agent}
              <ChevronDown />
            </button>
            {props.options
              .filter((o) => ["model", "thought_level"].includes(o.category ?? ""))
              .map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className="agent-name"
                  title={o.name}
                  tabIndex={-1}
                  onClick={() =>
                    o.category === "model" || o.options.length > LONG_LIST
                      ? props.onOption(o.id)
                      : openMenu(
                          o.options.map((v) => ({
                            value: v.value,
                            label: v.name,
                            hint: v.description,
                            now: v.value === o.currentValue,
                          })),
                          (v) => props.onSet(o.id, v),
                        )
                  }
                >
                  <span className="agent-name-text">
                    {o.options.find((v) => v.value === o.currentValue)?.name ?? o.currentValue}
                  </span>
                  <ChevronDown />
                </button>
              ))}
            {working ? (
              <button
                type="button"
                className="agent-send stop"
                title="Stop (<Space>Ix)"
                aria-label="Stop"
                tabIndex={-1}
                onClick={props.onStop}
              >
                <Square />
              </button>
            ) : (
              <button
                type="button"
                className="agent-send"
                title="Send (Enter)"
                aria-label="Send"
                tabIndex={-1}
                disabled={!text.trim() && !images.length && !files.length}
                onClick={send}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

import {
  ArrowUp,
  Check,
  ChevronDown,
  Circle,
  Copy,
  FileText,
  History,
  Loader,
  Pencil,
  Plus,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { colorLines, type Span } from "./preview";
import { Fragment, memo, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { cachedSvg, fenceKind, renderSvg, svgSize, svgUrl, type DiagramKind } from "../core/diagram";
import type { AgentCommand, ConfigOption, ToolStatus } from "../agent/acp";
import type { Entry, SentFile } from "../agent/thread";
import { backend } from "../core/backend";
import { IconButton } from "../ui/ui";
import { highlight, type Item } from "./Picker";
import { Handle } from "./parts";
import { Glyph } from "./Tree";
import { fileUri, type AgentStatus } from "./agent";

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

// The agent's words with their code blocks: ```lang … ``` becomes a block, the rest stays text.
export function segments(text: string): { code: boolean; lang: string; body: string }[] {
  const out: { code: boolean; lang: string; body: string }[] = [];
  // The info string may carry more than the language (```js title="a.js"), and a closing fence may end the text.
  const src = text.replace(/\r\n/g, "\n");
  const re = /```([^\n]*)\n([\s\S]*?)(```|$)/g;
  let at = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > at) {
      out.push({ code: false, lang: "", body: src.slice(at, m.index) });
    }
    out.push({ code: true, lang: m[1].trim().split(/\s+/)[0] ?? "", body: m[2].replace(/\n$/, "") });
    at = m.index + m[0].length;
  }
  if (at < src.length) {
    out.push({ code: false, lang: "", body: src.slice(at) });
  }
  return out;
}

// One turn per question: the question, then what the agent looked at, then its answer. Each item keeps its index.
export function turns(entries: readonly Entry[]): { e: Entry; n: number }[][] {
  const out: { e: Entry; n: number }[][] = [];
  entries.forEach((e, n) => {
    if (e.kind === "user" || out.length === 0) {
      out.push([]);
    }
    out[out.length - 1].push({ e, n });
  });
  // a stable sort: the question stays first, tool calls come before the text
  const rank = (e: Entry) => (e.kind === "user" ? 0 : e.kind === "tool" ? 1 : 2);
  return out.map((t) => t.sort((a, b) => rank(a.e) - rank(b.e) || a.n - b.n));
}

// `code`, **bold** (also across a line break), *italic* and [text](url) in a line of text.
export type Token =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "link"; text: string; url: string };

// Only http(s) and mailto links become anchors and open in the system browser; anything else stays as written.
const SAFE_LINK = /^(?:https?:|mailto:)/i;

// the end of the inline code that opens at `open`, or -1 when the line has none
function codeEnd(text: string, open: number): number {
  for (let k = open + 1; k < text.length; k++) {
    if (text[k] === "\n") {
      return -1;
    }
    if (text[k] === "`") {
      return k > open + 1 ? k : -1;
    }
  }
  return -1;
}

// the end of the **bold** that opens at `open`: the text holds no star, may cross a line break
function strongEnd(text: string, open: number): number {
  let k = open + 2;
  while (k < text.length && text[k] !== "*") {
    k++;
  }
  return k > open + 2 && text[k] === "*" && text[k + 1] === "*" ? k : -1;
}

// the end of the *italic* that opens at `open`: no line break and no star inside, no space at either edge
function emEnd(text: string, open: number): number {
  const first = text[open + 1];
  if (first === undefined || first === "*" || /\s/.test(first)) {
    return -1;
  }
  let k = open + 2;
  while (k < text.length && text[k] !== "*" && text[k] !== "\n") {
    k++;
  }
  return text[k] === "*" && !/\s/.test(text[k - 1]) ? k : -1;
}

// the closing ")" of the destination that opens at `open`, or -1; parentheses inside it may nest,
// so a link to .../Function_(mathematics) is a link, while a space or a line break ends it
function linkEnd(text: string, open: number): number {
  if (text[open] !== "(") {
    return -1;
  }
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    if (text[k] === ")") {
      if (depth === 1) {
        return k > open + 1 ? k : -1;
      }
      depth--;
    } else if (text[k] === "(") {
      depth++;
    } else if (/\s/.test(text[k])) {
      return -1;
    }
  }
  return -1;
}

// The tokenizer walks the text once and remembers where it already found no closing bracket, so a line of
// repeated "[" is linear; a regex split rescanned the rest of the line at every "[".
export function inline(text: string): Token[] {
  const out: Token[] = [];
  let run = 0; // where the text that stays as written begins
  let noLink = 0; // before this index every "[" closes at the "]" whose link already failed
  let i = 0;
  const keep = (end: number) => {
    if (end > run) {
      out.push({ kind: "text", text: text.slice(run, end) });
    }
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "`") {
      const end = codeEnd(text, i);
      if (end > 0) {
        keep(i);
        out.push({ kind: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        run = i;
        continue;
      }
    } else if (c === "*") {
      const strong = strongEnd(text, i);
      if (strong > 0) {
        keep(i);
        out.push({ kind: "strong", text: text.slice(i + 2, strong) });
        i = strong + 2;
        run = i;
        continue;
      }
      const em = emEnd(text, i);
      if (em > 0) {
        keep(i);
        out.push({ kind: "em", text: text.slice(i + 1, em) });
        i = em + 1;
        run = i;
        continue;
      }
    } else if (c === "[" && i >= noLink) {
      let close = i + 1;
      while (close < text.length && text[close] !== "]" && text[close] !== "\n") {
        close++;
      }
      if (text[close] !== "]") {
        // the line has no "]" left, so no "[" before its end can close either
        noLink = close;
        i++;
        continue;
      }
      const end = linkEnd(text, close + 1);
      const url = end > 0 ? text.slice(close + 2, end) : "";
      if (end > 0) {
        keep(i);
        // a destination the panel does not open stays as written, as it did before
        out.push(
          SAFE_LINK.test(url)
            ? { kind: "link", text: text.slice(i + 1, close), url }
            : { kind: "text", text: text.slice(i, end + 1) },
        );
        i = end + 1;
        run = i;
        continue;
      }
      noLink = close; // every "[" up to here closes at the same "]" and fails the same way
    }
    i++;
  }
  keep(text.length);
  return out;
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {inline(text).map((t, i) => {
        switch (t.kind) {
          case "code":
            return <code key={i}>{t.text}</code>;
          case "strong":
            // the inside is Markdown again: **`foo`** draws foo as code; a code span's own text stays literal
            return (
              <strong key={i}>
                <Inline text={t.text} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <Inline text={t.text} />
              </em>
            );
          case "link":
            return (
              <a
                key={i}
                href={t.url}
                onClick={(e) => {
                  e.preventDefault();
                  void backend.openURL(t.url);
                }}
              >
                {t.text}
              </a>
            );
          default:
            return t.text;
        }
      })}
    </>
  );
}

export type ListItem = { text: string; depth: number; ordered?: boolean };

export type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; level: number; text: string }
  // start is the first number of an ordered list, kept when it is not 1
  | { kind: "list"; ordered: boolean; start?: number; items: ListItem[] }
  | { kind: "quote"; text: string }
  | { kind: "rule" }
  // align is the header's cells' alignment (":---:"), one entry per column
  | { kind: "table"; head: string[]; align: ("left" | "center" | "right" | undefined)[]; rows: string[][] };

// indentation in columns: a tab advances to the next tab stop, a space one column
const TAB = 4;
function indentCols(ws: string): number {
  let cols = 0;
  for (const c of ws) {
    cols += c === "\t" ? TAB - (cols % TAB) : 1;
  }
  return cols;
}

// one row's cells: the outer pipes are not cells, an escaped pipe is text in its cell
const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/\\\|/g, "\u0000")
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim().replace(/\u0000/g, "|"));

// the dashes under a table's header: every cell is "---", ":---" or ":---:"
const isDelimiter = (row: string): boolean => {
  const c = cells(row);
  return c.length > 0 && c.every((x) => /^:?-+:?$/.test(x));
};

// where one header cell's column sits: ":---" left, "---:" right, ":---:" in the middle, "---" the default
const alignment = (cell: string): "left" | "center" | "right" | undefined =>
  cell.startsWith(":") && cell.endsWith(":")
    ? "center"
    : cell.endsWith(":")
      ? "right"
      : cell.startsWith(":")
        ? "left"
        : undefined;

// The agent writes Markdown; the text between its code fences becomes headings, lists, quotes, rules, tables and
// paragraphs. A single newline inside a paragraph stays a line break (the panel draws text as it is, not as a page).
export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let items: ListItem[] = [];
  let ordered = false;
  let start: number | undefined;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) {
      out.push({ kind: "p", text: para.join("\n") });
      para = [];
    }
  };
  const flushList = () => {
    if (items.length) {
      out.push(start === undefined ? { kind: "list", ordered, items } : { kind: "list", ordered, start, items });
      items = [];
      start = undefined;
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      out.push({ kind: "quote", text: quote.join("\n") });
      quote = [];
    }
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (!line.trim()) {
      // A blank line loosens a list but does not end it; the next non-list line does.
      flushPara();
      flushQuote();
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      flushAll();
      out.push({ kind: "h", level: heading[1].length, text: heading[2] });
      continue;
    }
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) {
      flushAll();
      out.push({ kind: "rule" });
      continue;
    }
    // a table: a row of cells over a row of dashes with the same count, its rows until one has no pipe
    const under = i + 1 < lines.length ? lines[i + 1].trimEnd() : "";
    if (line.includes("|") && under.includes("|") && isDelimiter(under)) {
      const head = cells(line);
      const dels = cells(under);
      if (head.length === dels.length) {
        flushAll();
        const rows: string[][] = [];
        let j = i + 2;
        for (; j < lines.length && lines[j].includes("|"); j++) {
          const row = cells(lines[j].trimEnd());
          // the reading view pads short rows and drops the extra cells, so every row has the header's width
          rows.push([...row.slice(0, head.length), ...Array(Math.max(0, head.length - row.length)).fill("")]);
        }
        i = j - 1; // the loop's i++ takes the first line after the table
        out.push({ kind: "table", head, align: dels.map(alignment), rows });
        continue;
      }
    }
    const bullet = /^([ \t]*)[-*+][ \t]+(.*)$/.exec(line);
    const numbered = bullet ? null : /^([ \t]*)(\d{1,9})[.)][ \t]+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushPara();
      flushQuote();
      const isOrdered = !bullet;
      const depth = Math.floor(indentCols((bullet ?? numbered)![1]) / 2);
      // A deeper item nests in the open list; a changed marker at the top level starts a new one.
      if (items.length && depth === 0 && ordered !== isOrdered) {
        flushList();
      }
      if (!items.length) {
        ordered = isOrdered;
        // a list that goes on after a code block starts at its own number, not at 1
        const first = numbered ? Number(numbered[2]) : 1;
        start = first === 1 ? undefined : first;
      }
      const text = bullet ? bullet[2] : numbered![3];
      items.push(isOrdered === ordered ? { text, depth } : { text, depth, ordered: isOrdered });
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      flushPara();
      flushList();
      quote.push(quoted[1]);
      continue;
    }
    // A wrapped list item: its continuation line belongs to the item instead of ending the list.
    if (items.length && /^[ \t]{2,}\S/.test(lines[i])) {
      const last = items[items.length - 1];
      last.text = `${last.text} ${line.trim()}`;
      continue;
    }
    flushList();
    flushQuote();
    para.push(line);
  }
  flushAll();
  return out;
}

// A list element holds items with one marker; a marker change among siblings starts another element.
interface ListGroup {
  ordered: boolean;
  items: { text: string; children: ListGroup[] }[];
}

interface ListNode {
  text: string;
  ordered: boolean;
  children: ListNode[];
}

function groupSiblings(nodes: readonly ListNode[]): ListGroup[] {
  const out: ListGroup[] = [];
  for (const n of nodes) {
    const item = { text: n.text, children: groupSiblings(n.children) };
    const last = out[out.length - 1];
    if (last && last.ordered === n.ordered) {
      last.items.push(item);
    } else {
      out.push({ ordered: n.ordered, items: [item] });
    }
  }
  return out;
}

// Flat items with a depth become a tree of real lists, so an item draws its children inside itself instead of at a margin.
function listTree(items: readonly ListItem[], base: boolean): ListGroup[] {
  const roots: ListNode[] = [];
  const open: { depth: number; node: ListNode }[] = [];
  for (const it of items) {
    const node: ListNode = { text: it.text, ordered: it.ordered ?? base, children: [] };
    while (open.length && open[open.length - 1].depth >= it.depth) {
      open.pop();
    }
    (open.length ? open[open.length - 1].node.children : roots).push(node);
    open.push({ depth: it.depth, node });
  }
  return groupSiblings(roots);
}

function ListBlock({ group, start }: { group: ListGroup; start?: number }) {
  const rows = group.items.map((it, n) => (
    <li key={n}>
      <Inline text={it.text} />
      {it.children.map((c, m) => (
        <ListBlock key={m} group={c} />
      ))}
    </li>
  ));
  return group.ordered ? (
    <ol className="agent-list-block" start={start}>
      {rows}
    </ol>
  ) : (
    <ul className="agent-list-block">{rows}</ul>
  );
}

// A piece of the agent's answer between two code blocks: its Markdown, drawn as the few blocks the panel knows.
export function Blocks({ text }: { text: string }) {
  return (
    <>
      {blocks(text).map((b, i) => {
        switch (b.kind) {
          case "h": {
            // The answer is a fragment of the page, so its headings start at h2; the classes keep the token sizes.
            const Tag = `h${Math.min(b.level + 1, 4)}` as "h2" | "h3" | "h4";
            return (
              <Tag key={i} className={`agent-heading h${Math.min(b.level, 3)}`}>
                <Inline text={b.text} />
              </Tag>
            );
          }
          case "list": {
            return (
              <Fragment key={i}>
                {listTree(b.items, b.ordered).map((g, n) => (
                  <ListBlock key={n} group={g} start={n === 0 ? b.start : undefined} />
                ))}
              </Fragment>
            );
          }
          case "quote":
            return (
              <blockquote key={i} className="agent-quote">
                <Inline text={b.text} />
              </blockquote>
            );
          case "rule":
            return <hr key={i} className="agent-rule" />;
          case "table":
            return (
              <table key={i} className="agent-table">
                <thead>
                  <tr>
                    {b.head.map((c, n) => (
                      <th key={n} style={b.align[n] ? { textAlign: b.align[n] } : undefined}>
                        <Inline text={c} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, m) => (
                    <tr key={m}>
                      {r.map((c, n) => (
                        <td key={n} style={b.align[n] ? { textAlign: b.align[n] } : undefined}>
                          <Inline text={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          default:
            return (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            );
        }
      })}
    </>
  );
}

// the names a fence uses, as the file extension the editor knows the language by
const EXT: Record<string, string> = {
  golang: "go",
  python: "py",
  typescript: "ts",
  javascript: "js",
  rust: "rs",
  bash: "sh",
  shell: "sh",
  zsh: "sh",
  yaml: "yml",
  markdown: "md",
  csharp: "cs",
  ruby: "rb",
};

// A ```mermaid or ```plantuml fence becomes the picture the reading view draws; the source stays until it is there,
// and on a failure it stays with the message under it. The draw waits for a pause: an answer arrives in chunks and a
// half-written diagram does not draw.
function Diagram({ kind, body }: { kind: DiagramKind; body: string }) {
  const [done, setDone] = useState<{ body: string; svg?: string; error?: string }>({ body: "" });
  useEffect(() => {
    let live = true;
    const ready = cachedSvg(kind, body);
    if (ready !== undefined) {
      setDone({ body, svg: ready });
      return;
    }
    const timer = window.setTimeout(() => {
      renderSvg(kind, body).then(
        (svg) => live && setDone({ body, svg }),
        (e) => live && setDone({ body, error: String(e?.message ?? e) }),
      );
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [kind, body]);
  // a newer fence is drawing: its source shows, not the picture of the older text
  const fresh = done.body === body;
  const svg = fresh ? done.svg : undefined;
  if (svg !== undefined) {
    return <img className="agent-diagram" src={svgUrl(svg)} alt={`${kind} diagram`} {...svgSize(svg)} />;
  }
  return (
    <>
      <pre>{body}</pre>
      {fresh && done.error && <p className="agent-diagram-error">{done.error}</p>}
    </>
  );
}

export function Code({ lang, body }: { lang: string; body: string }) {
  const [copied, setCopied] = useState(false);
  const [spans, setSpans] = useState<Span[][] | null>(null);
  const diagram = fenceKind(lang);
  // the editor's own colors; plain text until they are there, and for a language it doesn't know
  useEffect(() => {
    if (diagram) {
      return;
    }
    let live = true;
    const ext = EXT[lang.toLowerCase()] ?? lang.toLowerCase();
    if (ext && /^[a-z0-9+#-]+$/.test(ext)) {
      void colorLines(`code.${ext}`, body).then((s) => live && setSpans(s));
    }
    return () => {
      live = false;
    };
  }, [lang, body, diagram]);
  return (
    <figure className="agent-code">
      <figcaption>
        <span>{lang}</span>
        <button
          type="button"
          title="Copy"
          aria-label="Copy"
          tabIndex={-1}
          onClick={() => {
            const write = navigator.clipboard?.writeText(body);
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
      </figcaption>
      {diagram ? (
        <Diagram kind={diagram} body={body} />
      ) : (
        <pre>
          {spans
            ? spans.map((l, i) => (
                <div key={i}>
                  {l.map(([text, cls], j) => (
                    <span key={j} className={cls || undefined}>
                      {text}
                    </span>
                  ))}
                  {!l.length && " "}
                </div>
              ))
            : body}
        </pre>
      )}
    </figure>
  );
}

// The image of a paste, if it carries one; text pastes fall through to the field.
const base64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

// A path on disk as the link the agent gets: its name, its type when known, a file:// address.
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  md: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  json: "application/json",
  csv: "text/csv",
  yml: "text/yaml",
  yaml: "text/yaml",
  zip: "application/zip",
};

export function linkedFile(path: string): SentFile {
  const name = path.split(/[\\/]/).pop() || path;
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const mimeType = MIME[ext];
  return { uri: fileUri("", path), name, ...(mimeType ? { mimeType } : {}) };
}

// The MIME type of a path when it is an image: those go to the agent as image blocks (with a thumbnail), not as links.
const imageMime = (path: string): string | undefined => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const mime = MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
  return mime?.startsWith("image/") ? mime : undefined;
};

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
const Row = memo(function Row({ e, done }: { e: Entry; done: boolean }) {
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

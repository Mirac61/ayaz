import type { Entry } from "../agent/thread";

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
export interface ListGroup {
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
export function listTree(items: readonly ListItem[], base: boolean): ListGroup[] {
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

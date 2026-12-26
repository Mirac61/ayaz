// Pure nbformat v4 data model, parsing, serialization, outline extraction, and ANSI-to-HTML rendering.

export type CellType = "code" | "markdown" | "raw";

export interface NotebookOutput {
  output_type: string;
  name?: string;
  text?: string | string[];
  data?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  execution_count?: number | null;
  ename?: string;
  evalue?: string;
  traceback?: string[];
  [key: string]: unknown;
}

export interface NotebookCell {
  id: string;
  cell_type: CellType;
  source: string;
  metadata: Record<string, unknown>;
  execution_count: number | null;
  outputs: NotebookOutput[];
  extra: Record<string, unknown>;
}

export interface NotebookDoc {
  nbformat: number;
  nbformat_minor: number;
  metadata: Record<string, unknown>;
  cells: NotebookCell[];
  extra: Record<string, unknown>;
  indent: number;
}

export interface OutlineItem {
  index: number;
  level: number;
  text: string;
}

let idSeq = 0;

export function makeCellId(): string {
  idSeq += 1;
  return `c-${Date.now().toString(36)}-${idSeq.toString(36)}`;
}

export function fromLines(v: unknown): string {
  if (Array.isArray(v)) {
    return v.map((x) => (typeof x === "string" ? x : "")).join("");
  }
  return typeof v === "string" ? v : "";
}

export function toLines(text: string): string[] {
  if (!text) {
    return [];
  }
  const lines = text.split("\n");
  return lines
    .slice(0, -1)
    .map((l) => `${l}\n`)
    .concat(lines[lines.length - 1] === "" ? [] : [lines[lines.length - 1]]);
}

export function newCell(cellType: CellType, source = ""): NotebookCell {
  return {
    id: makeCellId(),
    cell_type: cellType,
    source,
    metadata: {},
    execution_count: null,
    outputs: [],
    extra: {},
  };
}

function detectIndent(source: string): number {
  const m = source.match(/\n( +)"(?:cells|metadata|nbformat)"/);
  return m ? Math.min(4, Math.max(1, m[1].length)) : 1;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
}

export function parseNotebook(raw: string): NotebookDoc | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return null;
  }
  const root = json as Record<string, unknown>;
  if (!Array.isArray(root.cells)) {
    return null;
  }
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(root)) {
    if (k !== "cells" && k !== "metadata" && k !== "nbformat" && k !== "nbformat_minor") {
      extra[k] = v;
    }
  }
  const cells: NotebookCell[] = root.cells
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && !Array.isArray(c))
    .map((c) => {
      const ct = c.cell_type === "markdown" ? "markdown" : c.cell_type === "raw" ? "raw" : "code";
      const cellExtra: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(c)) {
        if (!["id", "cell_type", "source", "metadata", "execution_count", "outputs"].includes(k)) {
          cellExtra[k] = v;
        }
      }
      return {
        id: typeof c.id === "string" && c.id ? c.id : makeCellId(),
        cell_type: ct,
        source: fromLines(c.source),
        metadata: asRecord(c.metadata),
        execution_count: typeof c.execution_count === "number" ? c.execution_count : null,
        outputs: Array.isArray(c.outputs) ? (c.outputs as NotebookOutput[]) : [],
        extra: cellExtra,
      };
    });
  return {
    nbformat: typeof root.nbformat === "number" ? root.nbformat : 4,
    nbformat_minor: typeof root.nbformat_minor === "number" ? root.nbformat_minor : 5,
    metadata: asRecord(root.metadata),
    cells,
    extra,
    indent: detectIndent(raw),
  };
}

export function serializeNotebook(doc: NotebookDoc): string {
  const out: Record<string, unknown> = {
    ...doc.extra,
    cells: doc.cells.map((c) => {
      const cell: Record<string, unknown> = {
        ...c.extra,
        cell_type: c.cell_type,
        id: c.id,
        metadata: c.metadata,
        source: toLines(c.source),
      };
      if (c.cell_type === "code") {
        cell.execution_count = c.execution_count;
        cell.outputs = c.outputs;
      }
      return cell;
    }),
    metadata: doc.metadata,
    nbformat: doc.nbformat,
    nbformat_minor: doc.nbformat_minor,
  };
  return `${JSON.stringify(out, null, doc.indent || 1)}\n`;
}

export function notebookLanguage(doc: NotebookDoc): string {
  const ks = doc.metadata.kernelspec as Record<string, unknown> | undefined;
  const li = doc.metadata.language_info as Record<string, unknown> | undefined;
  const raw = typeof ks?.language === "string" ? ks.language : typeof li?.name === "string" ? li.name : "python";
  return raw.toLowerCase();
}

export function extractOutline(doc: NotebookDoc): OutlineItem[] {
  const items: OutlineItem[] = [];
  doc.cells.forEach((cell, index) => {
    if (cell.cell_type !== "markdown") {
      return;
    }
    let inFence = false;
    for (const line of cell.source.split("\n")) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        continue;
      }
      const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (m) {
        items.push({ index, level: m[1].length, text: m[2].trim() });
      }
    }
  });
  return items;
}

// eslint-disable-next-line no-control-regex
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ANSI_FG: Record<number, string> = {
  30: "var(--ansi-black, #1f2328)",
  31: "var(--ansi-red, #cf222e)",
  32: "var(--ansi-green, #1a7f37)",
  33: "var(--ansi-yellow, #9a6700)",
  34: "var(--ansi-blue, #0969da)",
  35: "var(--ansi-magenta, #8250df)",
  36: "var(--ansi-cyan, #1b7c83)",
  37: "var(--ansi-white, #6e7781)",
  90: "var(--ansi-bright-black, #6e7781)",
  91: "var(--ansi-bright-red, #ff6b6b)",
  92: "var(--ansi-bright-green, #51cf66)",
  93: "var(--ansi-bright-yellow, #fcc419)",
  94: "var(--ansi-bright-blue, #4dabf7)",
  95: "var(--ansi-bright-magenta, #cc5de8)",
  96: "var(--ansi-bright-cyan, #3bc9db)",
  97: "var(--ansi-bright-white, #e9ecef)",
};

// Converts ANSI SGR escape sequences into escaped HTML spans.
export function ansiToHtml(input: string): string {
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)m/g;
  let fg = "";
  let bold = false;
  let dim = false;
  let italic = false;
  let underline = false;
  let last = 0;
  let out = "";
  let open = false;

  const closeSpan = () => {
    if (open) {
      out += "</span>";
      open = false;
    }
  };
  const openSpan = () => {
    const styles: string[] = [];
    if (fg) {
      styles.push(`color:${fg}`);
    }
    if (bold) {
      styles.push("font-weight:600");
    }
    if (dim) {
      styles.push("opacity:0.65");
    }
    if (italic) {
      styles.push("font-style:italic");
    }
    if (underline) {
      styles.push("text-decoration:underline");
    }
    if (styles.length > 0) {
      out += `<span style="${styles.join(";")}">`;
      open = true;
    }
  };

  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    if (m.index > last) {
      out += escapeHtml(input.slice(last, m.index));
    }
    last = re.lastIndex;
    const codes = (m[1] || "0").split(";").map((n) => Number.parseInt(n || "0", 10));
    closeSpan();
    for (const c of codes) {
      if (c === 0) {
        fg = "";
        bold = false;
        dim = false;
        italic = false;
        underline = false;
      } else if (c === 1) {
        bold = true;
      } else if (c === 2) {
        dim = true;
      } else if (c === 3) {
        italic = true;
      } else if (c === 4) {
        underline = true;
      } else if (c === 22) {
        bold = false;
        dim = false;
      } else if (c === 23) {
        italic = false;
      } else if (c === 24) {
        underline = false;
      } else if (c === 39) {
        fg = "";
      } else if (ANSI_FG[c]) {
        fg = ANSI_FG[c];
      }
    }
    openSpan();
  }
  if (last < input.length) {
    out += escapeHtml(input.slice(last));
  }
  closeSpan();
  return out;
}

export function appendStreamOutput(outputs: NotebookOutput[], name: "stdout" | "stderr", chunk: string): NotebookOutput[] {
  const last = outputs[outputs.length - 1];
  if (last && last.output_type === "stream" && last.name === name) {
    const merged = fromLines(last.text) + chunk;
    return [...outputs.slice(0, -1), { ...last, text: toLines(merged) }];
  }
  return [...outputs, { output_type: "stream", name, text: toLines(chunk) }];
}

export function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(2)}s`;
}

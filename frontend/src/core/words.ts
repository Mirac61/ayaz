import type { Text } from "@codemirror/state";

const counted = new WeakMap<Text, number>();
const MAX_DOC = 500_000; // characters; counting a bigger document on every keystroke would be felt

// Words as `wc -w` counts them. The status line asks on every cursor move, but a document value only changes with an edit,
// so the count is kept per value.
export function countWords(doc: Text): number | null {
  if (doc.length > MAX_DOC) {
    return null;
  }
  let n = counted.get(doc);
  if (n === undefined) {
    n = 0;
    for (const line of doc.iterLines()) {
      n += line.match(/\S+/g)?.length ?? 0;
    }
    counted.set(doc, n);
  }
  return n;
}

// The status line asks on every edit, but a new document value would miss the countWords cache and scan the whole
// document per keystroke. So the previous count stays while typing and is recomputed once typing pauses.
export class WordCounts {
  private last: { path: string; doc: Text; count: number | null } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  // The document the timer will count: a cursor move calls again with it and must not push the recount back.
  private pending: { path: string; doc: Text } | null = null;

  constructor(
    private readonly onChange: () => void,
    private readonly delay = 300,
  ) {}

  count(path: string, doc: Text): number | null {
    const last = this.last;
    if (last && last.path === path && last.doc === doc) {
      return last.count;
    }
    if (this.timer && this.pending?.path === path && this.pending.doc === doc) {
      return last?.count ?? null;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = null;
    // First sight of a file: the status line has no older count to show.
    if (!last || last.path !== path) {
      const count = countWords(doc);
      this.last = { path, doc, count };
      return count;
    }
    // An edit: keep the last count until typing pauses, then tell the status line about the new one.
    this.pending = { path, doc };
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pending = null;
      const count = countWords(doc);
      this.last = { path, doc, count };
      this.onChange();
    }, this.delay);
    return last.count;
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = null;
    this.last = null;
  }
}

// What the status line says about a selection: lines when it spans several, else characters. "" when empty.
export function selectionSize(doc: Text, from: number, to: number): string {
  if (from === to) {
    return "";
  }
  const lines = doc.lineAt(to).number - doc.lineAt(from).number + 1;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return lines > 1 ? plural(lines, "line") : plural(to - from, "char");
}

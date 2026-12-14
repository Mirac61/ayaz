import type { Text } from "@codemirror/state";

const MAX_MATCHES = 1000;
const MAX_DOC = 200_000; // characters; a bigger file would make every cursor move scan too much

type Scan = { owner: string; doc: Text; query: string; starts: number[]; more: boolean };

const keyOf = (query: RegExp) => `${query.flags}/${query.source}`;

// Where each match of the query starts.
function scan(owner: string, doc: Text, query: RegExp): Scan {
  const re = new RegExp(query.source, query.flags.replace("g", "") + "g");
  const starts: number[] = [];
  let more = false;
  for (const m of doc.toString().matchAll(re)) {
    if (starts.length === MAX_MATCHES) {
      more = true;
      break;
    }
    starts.push(m.index);
  }
  return { owner, doc, query: keyOf(query), starts, more };
}

// "3/12": the match at or before the cursor out of all of them, like nvim's search count; "12/1000+" when there are more.
function at(starts: number[], more: boolean, head: number): string {
  let lo = 0,
    hi = starts.length; // how many matches start at or before head
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= head) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return `${Math.min(Math.max(lo, 1), starts.length)}/${starts.length}${more ? "+" : ""}`;
}

// One (document, query) pair is kept: the status line asks on every cursor move.
let cache: Scan | null = null;

// null for a document too big to scan on every cursor move.
export function searchCount(doc: Text, query: RegExp, head: number): string | null {
  if (doc.length > MAX_DOC) {
    return null;
  }
  const key = keyOf(query);
  if (cache?.doc !== doc || cache.query !== key) {
    cache = scan("", doc, query);
  }
  return at(cache.starts, cache.more, head);
}

// While typing, the offsets of the last scan are off by the edit. The status line keeps the last number until typing
// pauses, then rescans once; a cursor move on the same document only binary-searches.
export class SearchCounts {
  private last: Scan | null = null;
  private shown: string | null = null;
  private head = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  // What the timer will scan: a cursor move calls again with it and must not push the rescan back.
  private pending: { owner: string; doc: Text; key: string } | null = null;

  constructor(
    private readonly onChange: () => void,
    private readonly delay = 300,
  ) {}

  count(owner: string, doc: Text, query: RegExp, head: number): string | null {
    this.head = head;
    if (doc.length > MAX_DOC) {
      this.clear();
      return null;
    }
    const key = keyOf(query);
    const last = this.last;
    if (last && last.owner === owner && last.doc === doc && last.query === key) {
      return (this.shown = at(last.starts, last.more, head));
    }
    const p = this.pending;
    if (this.timer && last && p && p.owner === owner && p.doc === doc && p.key === key) {
      return this.shown;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = null;
    // Another file or a new search: count now.
    if (!last || last.owner !== owner || last.query !== key) {
      this.last = scan(owner, doc, query);
      return (this.shown = at(this.last.starts, this.last.more, head));
    }
    // The same file and search, edited: keep the last number until typing pauses.
    this.pending = { owner, doc, key };
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pending = null;
      this.last = scan(owner, doc, query);
      this.shown = at(this.last.starts, this.last.more, this.head);
      this.onChange();
    }, this.delay);
    return this.shown;
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = null;
    this.last = null;
    this.shown = null;
  }
}

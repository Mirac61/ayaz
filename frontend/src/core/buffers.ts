import type { EditorState, Text } from "@codemirror/state";
import type { Files } from "./backend";

export interface Buffer {
  path: string;
  state: EditorState;
  mtime: number; // mtime the buffer was read or last written with, 0 = not on disk yet
  saved: Text; // doc as on disk, for the dirty flag
  eol: Eol; // the file's line ending: the doc holds "\n" only, save writes eol back
  plain: boolean; // a line over LONG_LINE: opened without highlighting. Set where the text is read, not per status update.
  pendingCreate?: boolean; // the file is not on disk yet and waits for a save, even when the text is empty
}

export type Eol = "\n" | "\r\n";

// shortcut: a file mixing both endings is written back with the first line's, upgrade when someone minds.
export const eolOf = (text: string): Eol => (/\r\n/.test(text.slice(0, text.indexOf("\n") + 1)) ? "\r\n" : "\n");
// M51 (lives here so Buffer can use it without importing the editor): from a line of ~32 KB on, highlighting costs
// 15–25 ms per key (16 KB: 6 ms). Such files (minified code, one-line JSON) open as plain text.
export const LONG_LINE = 20_000;
export function hasLongLine(doc: string): boolean {
  for (let at = 0; at < doc.length;) {
    const nl = doc.indexOf("\n", at);
    if ((nl < 0 ? doc.length : nl) - at > LONG_LINE) {
      return true;
    }
    if (nl < 0) {
      break;
    }
    at = nl + 1;
  }
  return false;
}
export const lf = (text: string) => text.replace(/\r\n/g, "\n");

// Buffers with no file: the debugger's output, git HEAD snapshots, files at a commit (rev://), or the in-app docs.
// The scheme of the in-app docs; here, not in docs/docsData.ts, so asking "is this a docs path" doesn't load all the text.
export const DOCS = "docs://";
export const isVirtual = (path: string) => /^(debug|head|idx|stage|docs|rev):\/\//.test(path);

export type Side = "HEAD" | "INDEX" | "BASE" | "OURS" | "THEIRS";
const STAGE_SIDE: Side[] = ["BASE", "OURS", "THEIRS"];

// The read-only sides of a comparison: the file at HEAD, as staged, or in merge stage 1 to 3 (stage://2/<path>).
// → the real path, which side and, for a merge stage, its number; null for any other path.
export function diffSide(path: string): { real: string; side: Side; stage?: number } | null {
  const m = /^(?:(head|idx):\/\/|stage:\/\/([123])\/)(.*)$/s.exec(path);
  if (!m) {
    return null;
  }
  return m[2]
    ? { real: m[3], side: STAGE_SIDE[+m[2] - 1], stage: +m[2] }
    : { real: m[3], side: m[1] === "head" ? "HEAD" : "INDEX" };
}

// head://<path>, idx://<path> or stage://<n>/<path> and <path> are the sides of a comparison.
// Two different sides of the same file (ours and theirs in the merge view).
export const isSiblingSides = (a: string, b: string) => {
  const x = diffSide(a),
    y = diffSide(b);
  return !!x && !!y && x.real === y.real && a !== b;
};
// Two buffers of one diff split: a side and its file, or a commit's file before and after.
// A commit's sides are paired by their opener, not by their paths: a rename has two names, and two different files of
// one commit must not pair. `pairs` maps a side to the side it was opened with.
export function isDiffPair(a: string, b: string, pairs?: ReadonlyMap<string, string>): boolean {
  return diffSide(a)?.real === b || diffSide(b)?.real === a || pairs?.get(a) === b;
}

// The left side of a diff split, the one the line map starts from: a snapshot, or a commit's parent.
export const isBaseSide = (path: string) => !!diffSide(path) || !!parseRev(path)?.rev.endsWith("^");

// rev://<rev>/<file>: a file as it was at a commit (`<hash>`, or `<hash>^` for its first parent), read-only.
export function parseRev(path: string): { rev: string; file: string } | null {
  // [\s\S]: a listed name may hold a line terminator (git prints them NUL-delimited)
  const m = /^rev:\/\/([^/]+)\/([\s\S]*)$/.exec(path);
  return m ? { rev: m[1], file: m[2] } : null;
}

// The two sides of a commit's file diff: before (the first parent, the old path after a rename) and after.
// A side the file doesn't have (added, deleted, root commit) loads empty.
export const revSides = (hash: string, f: { path: string; oldPath?: string }) => ({
  left: `rev://${hash}^/${f.oldPath || f.path}`,
  right: `rev://${hash}/${f.path}`,
});

// A file that is not on disk yet counts as unsaved even with empty text, so :wa creates it.
export const isDirty = (b: Buffer) => !!b.pendingCreate || !b.state.doc.eq(b.saved);

// Go's text for a missing file or folder, on POSIX and on Windows.
export const notFound = (e: unknown) => /no such file|cannot find the (file|path) specified/i.test(String(e));

// What a change on disk means for a loaded buffer. "reload": a clean buffer should take the new content.
export type DiskState = { kind: "same" | "deleted" | "conflict" } | { kind: "reload"; content: string; mtime: number };

// The smallest single replacement that turns a into b, so cursors and folds outside it stay put.
export function diff(a: string, b: string) {
  let s = 0,
    e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) {
    s++;
  }
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) {
    e++;
  }
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

// Open files of one workspace. Buffers stay loaded when you switch away (nvim's `hidden`).
export class Buffers {
  private m = new Map<string, Buffer>();
  private swapped = new Map<string, Text>(); // path → the doc its swap holds (hot exit)
  private pending = new Map<string, Promise<Buffer>>(); // path → its running open: two panes must share one buffer

  constructor(
    private files: Files,
    private makeState: (path: string, doc: string) => Promise<EditorState>,
  ) {}

  get(path: string) {
    return this.m.get(path);
  }
  list() {
    return [...this.m.values()];
  }
  dirty() {
    return this.list().filter(isDirty);
  }
  // Writes every dirty buffer (Vim's 'autowrite' before :make); stops at the first that fails. Returns what it wrote.
  async saveDirty(): Promise<Buffer[]> {
    const d = this.dirty();
    for (const b of d) {
      await this.save(b);
    }
    // whoever runs the files from disk must not start on older text than the one on screen
    const late = this.dirty()[0];
    if (late) {
      throw new Error(`"${late.path}" changed while saving: run it again`);
    }
    return d;
  }
  // "autoSave": writes the dirty files and returns how many. With settled, only those whose text is still what the
  // previous call saw, so nothing is written mid-typing. New files wait for :w (they may never be meant to exist), and
  // held paths too (an agent's unreviewed edit). A file changed on disk is left for :w! or :e!.
  private seen = new WeakMap<Buffer, Text>();
  private autoFailed = new WeakMap<Buffer, { doc: Text; mtime: number }>();
  async autoSave(held: (path: string) => boolean, settled: boolean): Promise<number> {
    let saved = 0;
    let failed: unknown;
    for (const b of this.dirty()) {
      const doc = b.state.doc;
      const typing = settled && this.seen.get(b) !== doc;
      this.seen.set(b, doc);
      const prevFail = this.autoFailed.get(b);
      if (prevFail && prevFail.doc === doc && prevFail.mtime === b.mtime) {
        continue;
      }
      if (typing || b.pendingCreate || b.path.startsWith("/") || isVirtual(b.path) || held(b.path)) {
        continue;
      }
      try {
        await this.save(b);
        this.autoFailed.delete(b);
        saved++;
      } catch (e) {
        // Only suppress unchanged disk-conflict errors; transient failures (e.g. remote disconnect) retry next cycle.
        if (/changed on disk/i.test(e instanceof Error ? e.message : String(e))) {
          this.autoFailed.set(b, { doc, mtime: b.mtime });
        }
        failed = e;
      }
    }
    if (failed) {
      throw failed;
    }
    return saved;
  }
  // Forgets a buffer whose file was renamed or trashed.
  drop(path: string) {
    this.m.delete(path);
  }
  // Forgets the clean buffers among paths that inUse() doesn't claim (a closed file: document, syntax tree, undo history).
  // Virtual buffers stay, except a commit's sides: one buffer per commit would grow without bound.
  // Returns the ones it forgot.
  dropIdle(paths: string[], inUse: (b: Buffer) => boolean): Buffer[] {
    const gone: Buffer[] = [];
    for (const path of paths) {
      const b = this.m.get(path);
      if (b && (!isVirtual(path) || !!parseRev(path)) && !isDirty(b) && !inUse(b)) {
        this.m.delete(path);
        gone.push(b);
      }
    }
    return gone;
  }

  // Returns the loaded buffer, or reads the file. A missing file gives an empty new buffer (like `:e new.txt`).
  // Concurrent opens of one path share the running read: otherwise the pane and the map could end up with two
  // different buffers, and the dirty check before quitting would not see the edits in the one on screen.
  async open(path: string): Promise<Buffer> {
    const have = this.m.get(path);
    if (have) {
      return have;
    }
    const running = this.pending.get(path);
    if (running) {
      return running;
    }
    const job = this.loadFresh(path);
    const tracked: Promise<Buffer> = job.finally(() => {
      if (this.pending.get(path) === tracked) {
        this.pending.delete(path);
      }
    });
    this.pending.set(path, tracked);
    return tracked;
  }

  private async loadFresh(path: string): Promise<Buffer> {
    if (diffSide(path)) {
      const content = await this.sideText(path);
      // the scheme path, not the real one: the state is read-only and has no language server behind it
      const state = await this.makeState(path, lf(content));
      const b: Buffer = { path, state, mtime: 0, saved: state.doc, eol: "\n", plain: false };
      this.m.set(path, b);
      return b;
    }
    const rev = parseRev(path);
    if (rev) {
      const at = await this.files.gitFileAt(rev.file, rev.rev);
      // the path makes the buffer read-only (isVirtual); a file the commit doesn't have is an empty side
      const state = await this.makeState(path, lf(at.tracked ? at.text : ""));
      const b: Buffer = { path, state, mtime: 0, saved: state.doc, eol: "\n", plain: false };
      this.m.set(path, b);
      return b;
    }
    return this.load(path);
  }

  // The text and tracked flag of a diff side as git has it now; empty when the file is not there (new, or not staged).
  async sideSnapshot(path: string): Promise<{ text: string; tracked: boolean }> {
    const { real, side, stage } = diffSide(path)!;
    const snap = await (stage
      ? this.files.gitStage(real, stage)
      : side === "HEAD"
        ? this.files.gitHead(real)
        : this.files.gitIndex(real));
    return { text: snap.tracked ? lf(snap.text) : "", tracked: snap.tracked };
  }

  async sideText(path: string): Promise<string> {
    return (await this.sideSnapshot(path)).text;
  }

  // A buffer with no file behind it (the debugger's output, docs): read-only, never dirty, never read from disk or swapped.
  async virtual(path: string, doc = ""): Promise<Buffer> {
    const have = this.m.get(path);
    if (have) {
      return have;
    }
    const state = await this.makeState(path, doc);
    const b: Buffer = { path, state, mtime: 0, saved: state.doc, eol: "\n", plain: false };
    this.m.set(path, b);
    return b;
  }

  // Re-reads from disk and drops unsaved changes (`:e!`).
  async load(path: string): Promise<Buffer> {
    let content = "",
      mtime = 0;
    try {
      ({ content, mtime } = await this.files.readText(path));
    } catch (e) {
      if (!notFound(e)) {
        throw e;
      }
    }
    const eol = eolOf(content);
    const state = await this.makeState(path, lf(content));
    const b: Buffer = { path, state, mtime, saved: state.doc, eol, plain: hasLongLine(content) };
    this.m.set(path, b);
    return b;
  }

  // Compares the buffer with disk after a watcher event. A dirty buffer that matches disk becomes clean.
  async checkDisk(b: Buffer): Promise<DiskState> {
    let f;
    try {
      f = await this.files.readText(b.path);
    } catch (e) {
      if (!notFound(e)) {
        throw e;
      }
      return { kind: b.mtime ? "deleted" : "same" };
    }
    if (f.mtime === b.mtime) {
      return { kind: "same" };
    }
    const content = lf(f.content);
    if (content === b.state.doc.toString()) {
      b.mtime = f.mtime;
      b.saved = b.state.doc;
      b.pendingCreate = false;
      return { kind: "same" };
    }
    if (isDirty(b)) {
      return { kind: "conflict" };
    }
    b.eol = eolOf(f.content);
    b.plain = hasLongLine(content);
    return { kind: "reload", content, mtime: f.mtime };
  }

  // Hot exit (M49): a dirty buffer's text goes to its swap when it changed since the last write; a buffer that is
  // clean again (:w, undo, :e!) or no longer loaded (renamed, trashed) loses its swap. Library files have none.
  async syncSwaps(): Promise<void> {
    for (const b of this.list()) {
      if (b.path.startsWith("/") || isVirtual(b.path)) {
        continue;
      }
      const kept = this.swapped.get(b.path);
      if (isDirty(b) && !(kept && kept.eq(b.state.doc))) {
        const doc = b.state.doc;
        await this.files.swapWrite(b.path, doc.toString());
        this.swapped.set(b.path, doc);
      } else if (!isDirty(b) && kept) {
        await this.files.swapRemove(b.path);
        this.swapped.delete(b.path);
      }
    }
    for (const path of this.swapped.keys()) {
      if (this.m.has(path)) {
        continue;
      }
      await this.files.swapRemove(path);
      this.swapped.delete(path);
    }
  }

  // Hot exit on leaving the folder: writes the swaps now and returns the unsaved buffers whose current text no swap holds (library
  // files, or typed while a swap was being written).
  async backUp(): Promise<Buffer[]> {
    await this.syncSwaps();
    return this.dirty().filter((b) => !this.swapped.get(b.path)?.eq(b.state.doc));
  }

  // b's text came from its swap (a restore): the swap file is ours to update or remove from now on.
  adoptSwap(b: Buffer) {
    this.swapped.set(b.path, b.state.doc);
  }

  // Drops the swaps of every dirty buffer: the user threw the changes away (:qa!).
  async discardSwaps(): Promise<void> {
    for (const path of this.swapped.keys()) {
      await this.files.swapRemove(path);
    }
    this.swapped.clear();
  }

  // Writes the buffer. Without force, a file changed on disk since reading rejects ("file changed on disk").
  // One write at a time per buffer: a second one would still carry the old mtime and read as "changed on disk".
  save(b: Buffer, force = false): Promise<void> {
    const next = (this.saving.get(b) ?? Promise.resolve()).catch(() => {}).then(() => this.write(b, force));
    this.saving.set(b, next);
    return next;
  }

  private saving = new WeakMap<Buffer, Promise<void>>();

  private async write(b: Buffer, force: boolean): Promise<void> {
    if (isVirtual(b.path)) {
      throw new Error(`Cannot save virtual buffer: ${b.path}`);
    }
    const doc = b.state.doc;
    let expected = b.mtime;
    if (force) {
      expected = await this.files.readText(b.path).then(
        (f) => f.mtime,
        (e) => (notFound(e) ? 0 : Promise.reject(e)),
      );
    }
    b.mtime = await this.files.writeText(
      b.path,
      b.eol === "\n" ? doc.toString() : doc.toString().replace(/\n/g, b.eol),
      expected,
    );
    b.saved = doc;
    b.pendingCreate = false;
  }
}

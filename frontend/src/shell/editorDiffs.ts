import { Chunk } from "@codemirror/merge";
import type { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { Files } from "../core/backend";
import { isBaseSide, isDiffPair, isSiblingSides, diffSide, isVirtual, type Buffers, type Buffer } from "../core/buffers";
import { followLine, lineMap, syncMarks } from "../editor/diffmarks";
import { diffWith, gitTexts, headEffects, isDiffing, toggleDiff } from "../editor/gitgutter";
import { isReading, toggleReading } from "../editor/mdlive";

type PairMap = { a: Text; b: Text; map: { a: number[]; b: number[] } };

// What the diff code needs from the Editors that own it.
export interface DiffHost {
  files(): Files;
  buffers(): Buffers;
  panes(): Iterable<{ view?: EditorView; buf: Buffer | null }>;
  activeView(): EditorView | null;
  current(): Buffer | null;
}

// Inline diff against HEAD, diff splits (head:// and rev:// pairs) and their scroll and line marks, for one Editors.
export class EditorDiffs {
  private timer: ReturnType<typeof setTimeout> | undefined;
  // head view → its line map
  private pairMaps = new WeakMap<EditorView, PairMap>();
  // the sides of the commit diffs opened so far, each mapped to its counterpart: the paths cannot tell them apart
  private revPairs = new Map<string, string>();
  // The latest load per path, for what needs HEAD right after an open.
  private heads = new Map<string, Promise<void>>();

  constructor(private host: DiffHost) {}

  // The one pair a commit diff may couple: before and after of the same file, also after a rename.
  pairRevSides(left: string, right: string) {
    this.revPairs.set(left, right);
    this.revPairs.set(right, left);
  }

  // Keeps the other pane scrolled with `v` (showing b) when the two are a diff pair; false when they are not one.
  follow(v: EditorView, b: Buffer, o: { view?: EditorView; buf: Buffer | null }): boolean {
    if (!o.view || !o.buf) {
      return false;
    }
    if (isDiffPair(b.path, o.buf.path, this.revPairs)) {
      o.view.scrollDOM.scrollLeft = v.scrollDOM.scrollLeft;
      this.scrollToLine(v, o.view, isBaseSide(b.path));
      return true;
    }
    if (isSiblingSides(b.path, o.buf.path)) {
      o.view.scrollDOM.scrollLeft = v.scrollDOM.scrollLeft;
      this.scrollSibling(v, o.view, diffSide(b.path)!.real);
      return true;
    }
    return false;
  }

  // Ours leads theirs (or the other way round) through the file in the middle: a line of the leader is a line of the
  // file, which is a line of the follower. Without a file pane there is nothing to go through.
  private scrollSibling(lead: EditorView, follow: EditorView, real: string) {
    const file = [...this.host.panes()].find((p) => p.view && p.buf?.path === real)?.view;
    if (!file) {
      return;
    }
    const toFile = this.pairMap(lead, file).a,
      fromFile = this.pairMap(follow, file).b;
    followLine(
      lead,
      follow,
      toFile.map((f) => (f ? fromFile[f - 1] : 0)),
    );
  }

  private scrollToLine(lead: EditorView, follow: EditorView, leadIsHead: boolean) {
    const map = this.pairMap(leadIsHead ? lead : follow, leadIsHead ? follow : lead);
    followLine(lead, follow, leadIsHead ? map.a : map.b);
  }

  // The line map of a pair, built again only when one of the texts changed.
  private pairMap(head: EditorView, file: EditorView) {
    const a = head.state.doc,
      b = file.state.doc;
    let have = this.pairMaps.get(head);
    if (!have || have.a !== a || have.b !== b) {
      have = { a, b, map: lineMap(Chunk.build(a, b), a, b) };
      this.pairMaps.set(head, have);
    }
    return have.map;
  }

  // The head pane and the file pane of every open diff split.
  private diffPairs(): [EditorView, EditorView][] {
    const out: [EditorView, EditorView][] = [];
    for (const h of this.host.panes()) {
      if (!h.view || !h.buf || !isBaseSide(h.buf.path)) {
        continue;
      }
      for (const f of this.host.panes()) {
        if (f.view && f.buf && isDiffPair(h.buf.path, f.buf.path, this.revPairs)) {
          out.push([h.view, f.view]);
        }
      }
    }
    return out;
  }

  // Marks the changed lines of both sides, after edits have settled.
  // shortcut: full rediff per edit burst; upgrade to Chunk.updateA/updateB when big files lag
  scheduleMarks() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refreshMarks(), 150);
  }

  refreshMarks() {
    syncMarks(
      this.diffPairs(),
      [...this.host.panes()].flatMap((p) => (p.view ? [p.view] : [])),
    );
  }

  // Fetches the file's text at HEAD and in the index for the git gutter. Library files have none.
  loadHead(path: string): Promise<void> {
    const load = this.fetchHead(path);
    this.heads.set(path, load);
    return load;
  }

  private async fetchHead(path: string) {
    if (path.startsWith("/") || isVirtual(path)) {
      return;
    }
    const files = this.host.files();
    const [h, staged] = await Promise.all([files.gitHead(path).catch(() => null), files.gitIndex(path).catch(() => null)]);
    const b = this.host.buffers().get(path);
    if (!b) {
      return;
    }
    const { head, index } = gitTexts(h?.tracked ? h.text : null, staged?.tracked ? staged.text : null, b.state.doc);
    const effects = headEffects(b.state, head, index);
    const shown = [...this.host.panes()].filter((p) => p.buf === b);
    for (const p of shown) {
      p.view!.dispatch({ effects });
    } // dispatch() keeps b.state in step
    if (!shown.length) {
      b.state = b.state.update({ effects }).state;
    }
  }

  // <Space>gd in the active editor; false when there is nothing to compare with.
  async toggle(): Promise<boolean> {
    const v = this.host.activeView(),
      path = this.host.current()?.path;
    if (!v || !path) {
      return false;
    }
    await this.heads.get(path);
    // A diff that the reading view hides is shown again, not turned off.
    const hidden = isReading(v.state) && isDiffing(v.state);
    if (!hidden && !toggleDiff(v)) {
      return false;
    }
    this.uncover(v);
    return true;
  }

  // The reading view covers the editor, a diff in it included.
  uncover(v: EditorView) {
    if (isDiffing(v.state) && isReading(v.state)) {
      toggleReading(v);
    }
  }

  // <Space>fh: the active editor against an older text of its file; false without an editor.
  diffWith(original: Text) {
    const v = this.host.activeView();
    if (v) {
      diffWith(v, original);
      this.uncover(v);
    }
    return !!v;
  }
}

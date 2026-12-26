import { startDrag } from "./dnd";
import { EditorDiffs } from "./editorDiffs";
import { followAddress, mountViewer, toggleTarget } from "./editorViewers";
import { lastSearchQuery, recordingRegister, runEx, statusScopes, vimIdleIn, vimMode, watchVim } from "./editorVim";
import { getOriginalDoc } from "@codemirror/merge";
import { EditorState, Transaction, Annotation, Text, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { testResults, type FileResults } from "../core/testResults";
import { setTestResults } from "../editor/testgutter";
import { redo, undo, undoDepth } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import type { Files } from "../core/backend";
import type { Bytes } from "../core/upload";
import { Buffers, DOCS, diff, diffSide, isDirty, isVirtual, parseRev, type Buffer } from "../core/buffers";
import {
  closeServer,
  setLspHost,
  formatDocument,
  fileOps,
  toChanges,
  type FormatResult,
  type WorkspaceEdit,
} from "../editor/lsp";
import { proseCount } from "../editor/prose";
import {
  createState,
  editorExtensions,
  isProse,
  isWrapped,
  setNumbers,
  setWrap,
  settingsEffects,
  reloadLanguageTools,
  spellchecking,
  spellcheckAttr,
  noSpellcheckAttr,
  swapState,
} from "../editor/editor";
import type { LanguagePack } from "../lang/packs";
import { setDiagnostics } from "@codemirror/lint";
import { cleanupChanges } from "../editor/cleanup";
import { isReading, linkAt, toggleReading } from "../editor/mdlive";
import { resolveLink } from "../terminal/links";
import { openTerminal, setTermZoom, termFontSize, termZoom, type TermHandle, type TermOptions } from "../terminal/terminal";
import { BROWSER, COMPONENT, PREVIEW, hasComponent, isComponentFile, rememberBrowse, viewerFor } from "../core/viewers";
import "../viewers/browser";
import "../viewers/component";
import "../viewers/html";
import "../viewers/image";
import "../viewers/diagram";
import "../viewers/notebook";
import { diagramKind } from "../core/diagram";
import "../viewers/pdf";
import "../viewers/market";
import "../viewers/settings";
import { MARKET } from "./marketWish";
import { PAGES, SETTINGS, isPage } from "./pages";
import { backend } from "../core/backend";
import { notify } from "../core/notifications";
import { runExAlias } from "../editor/vim/setup";
import { Jumps, type Spot } from "./jumps";
import { historyRoute, viewPath } from "../editor/vim/setup";
import {
  breakpoints as breakpointsOf,
  getBreakpoint as getBreakpointOf,
  setBreakpoint as setBreakpointOn,
  setBreakpoints as setBreakpointLines,
  toggleBreakpoint,
  type Breakpoint,
} from "../editor/breakpoints";
import { setDebugLine } from "../editor/debugline";
import { agentDiff, closeDiff, noDiff, differsFromHead, isDiffing, ownDiff } from "../editor/gitgutter";
import { setEditorConfig } from "../core/editorconfig";
import { selectionSize, WordCounts } from "../core/words";
import { SearchCounts } from "../core/searchcount";
import { blameText, blameWaitsForSave, clearBlame as clearInlineBlame, showBlame as showInlineBlame } from "../editor/blame";
import { Waits } from "./waits";
import { UndoSteps } from "./undoSteps";
import { HiddenTerms } from "./terminals";
import { tabDirs } from "./stripWindow";
import { isVim, settings, setVim } from "../core/settings";
import { extOf } from "../lang/ext";
import { OUTPUT, PANEL, closedEvictions, cursorAt } from "./editorModel";
import type { Pane, Status } from "./editorModel";
export { OUTPUT, PANEL, closedEvictions, cursorAt, revPanePlan } from "./editorModel";
export type { Pane, RevPlan, RevSlot, Status } from "./editorModel";

// Marks changes copied from another pane showing the same buffer, so they aren't copied back.
const synced = Annotation.define<boolean>();
const RECENT_MAX = 100;
const TERM = "term://"; // a terminal's tab, next to the files'
const isTermTab = (t: string) => t.startsWith(TERM);

function showPress(btn: HTMLElement) {
  btn.addEventListener("pointerdown", () => {
    btn.classList.add("pressed");
    for (const end of ["pointerup", "pointercancel"]) {
      addEventListener(end, () => setTimeout(() => btn.classList.remove("pressed"), 120), { once: true });
    }
  });
}

export class Editors {
  readonly buffers: Buffers;
  private panes = new Map<number, Pane>();
  private mru: string[] = []; // buffers, most recent first
  private recentKey: string;
  private watched = new WeakSet<HTMLElement>(); // pane elements whose focus showViewer already follows
  private lastEditor = 0; // where files open while a terminal pane is active
  private tabs = new Map<number, string[]>(); // per pane: files shown in it, in the order first shown
  private alternates = new Map<number, string>();
  private recording: string | undefined; // what the last status said about macro recording
  private dirtyTabs = ""; // the dirty buffers' paths when the tabs were last drawn
  tabsOn = true; // set through setTabs
  cursors: Record<string, number> = {}; // from the session: where the cursor was when a file loads again
  bps: Record<string, Breakpoint[]> = {}; // from the session: the breakpoints a file gets when it loads again
  onBreakpointsChanged?: (path: string, bps: Breakpoint[]) => void;
  onTestClick?: (view: EditorView, line: number) => void; // a marker in the test gutter: run that test
  onRunClick?: (cmd: string) => void; // an arrow beside a Makefile target or Compose service
  onEditorMenu: (at: { x: number; y: number }, view: EditorView) => void = () => {}; // right click in editor text
  private shownResults = new Map<string, FileResults | undefined>(); // what each buffer was last given
  private jumps = new Map<number, Jumps>(); // per pane: back/forward across files
  private navigating = false; // nav() is opening a file: not a new jump
  private closed: string[] = []; // closed tabs, last on top (Cmd+Shift+T)
  private waits = new Waits(); // `ayaz --wait`: files somebody waits to see closed
  private hidden = new HiddenTerms();
  private diffsOf?: EditorDiffs;
  // Made on first use, so it can look at the panes and buffers as they are by then.
  private get diffs(): EditorDiffs {
    return (this.diffsOf ??= new EditorDiffs({
      files: () => this.files,
      buffers: () => this.buffers,
      panes: () => this.panes.values(),
      activeView: () => this.activeView(),
      current: () => this.current(),
    }));
  }

  // Fetches the file's text at HEAD and in the index for the git gutter.
  private loadHead(path: string): Promise<void> {
    return this.diffs.loadHead(path);
  }
  private lastEdits = new Map<string, number>(); // path → timestamp in ms when buffer was last modified
  private sourceOpened = new Set<string>(); // paths that have been displayed in an editor at least once
  private viewStates = new Map<string, unknown>(); // path → a viewer's zoom, pan or page, so a tab switch returns to it
  private opens = new Map<number, number>(); // pane → generation of its latest open: an older load must not show over it
  // buffer → its latest side refresh: an older read must not show over it
  private refreshSeq = new WeakMap<Buffer, number>();
  onTermExit: (id: number) => void = () => {}; // the shell in split pane id ended, or its last tab closed: the pane closes
  // the bottom panel's terminals changed: its header draws them
  onPanelTabs: (tabs: string[], current: string | undefined) => void = () => {};
  onPlus: (at: DOMRect, id: number) => void = () => {}; // the + in pane id's tab bar, at the button
  onTabMenu: (at: { x: number; y: number }, path: string, id: number) => void = () => {}; // right click on a tab
  // the x behind a split pane's name
  onPaneClose: (id: number) => void = () => {};
  onLivePreview: (file: string) => void = () => {};
  // a preview pane would like to be `px` tall, its tab bar included
  onPreviewHeight: (id: number, px: number) => void = () => {};
  // where the top line shows the files
  private tabHost: HTMLElement | null = null;
  private strips: { id: number; w: number }[] = []; // top-edge panes, see setStrips
  private steps = new UndoSteps(); // see there: u runs in the pane that made the latest step
  active = 0;
  private away = new Set<number>(); // panes of hidden workspaces
  // Shows the workspace of a hidden pane: only for somebody who asked to go there, see reveal().
  onReveal: (id: number) => void = () => {};
  reveal(id: number) {
    if (this.away.has(id)) {
      this.onReveal(id);
    }
    this.focus(id);
  }
  isAway(id: number) {
    return this.away.has(id);
  }
  setAway(ids: number[], current: number) {
    this.away = new Set(ids);
    if (this.away.has(this.lastEditor)) {
      this.lastEditor = current;
    }
  }

  // The root .editorconfig, read before the first buffer is made. Missing or unreadable: none.
  private editorConfig: Promise<void>;
  private loadEditorConfig() {
    // Looked up in the folder's listing first: reading a missing file would log an error in the console.
    return this.files
      .list("")
      .then((es) =>
        es.some((e) => e.name === ".editorconfig" && !e.dir) ? this.files.readText(".editorconfig") : { content: "" },
      )
      .then(
        (f) => setEditorConfig(f.content),
        () => setEditorConfig(""),
      );
  }

  constructor(
    private files: Files,
    private root: string,
    private wsId: string,
    private onStatus: (s: Status) => void,
  ) {
    this.editorConfig = this.loadEditorConfig();
    this.buffers = new Buffers(files, async (path, doc) => {
      await this.editorConfig;
      return createState(
        path,
        doc,
        wsId,
        root,
        (v, line) => this.onTestClick?.(v, line),
        (cmd) => this.onRunClick?.(cmd),
      );
    });
    testResults.subscribe(() => this.buffers.list().forEach((b) => this.pushResults(b.path)));
    setLspHost(wsId, { display: (path) => this.display(path), apply: async (e) => (await this.applyEdit(e)).length > 0 });
    this.recentKey = `ayaz.recent:${root}`;
  }

  private blameTimer: ReturnType<typeof setTimeout> | undefined;
  private blame?: { view: EditorView; path: string; line: number; text: string };
  private words = new WordCounts(() => this.emit());
  private searches = new SearchCounts(() => this.emit());

  // After "inlineBlame" changed in settings.json: drop the shown blame, or fetch it for the cursor line.
  private syncBlame() {
    if (settings().inlineBlame) {
      return this.scheduleBlame();
    }
    clearTimeout(this.blameTimer);
    const v = this.activeView();
    if (v) {
      clearInlineBlame(v);
    }
    this.blame = undefined;
    this.emit(false);
  }

  private scheduleBlame() {
    clearTimeout(this.blameTimer);
    if (!settings().inlineBlame) {
      return;
    }
    const p = this.panes.get(this.active);
    if (!p?.view || !p.buf || p.buf.path.startsWith("/") || isVirtual(p.buf.path)) {
      if (this.blame) {
        this.clearBlame(this.blame.view);
      }
      return;
    }
    const v = p.view,
      b = p.buf;
    // An unsaved big file would be copied and sent whole for every pause: no blame until it is saved.
    if (blameWaitsForSave(isDirty(b), v.state.doc.length)) {
      this.clearBlame(v);
      return;
    }
    const head = v.state.selection.main.head;
    const line = v.state.doc.lineAt(head).number;
    if (this.blame && (this.blame.view !== v || this.blame.path !== b.path || this.blame.line !== line)) {
      this.clearBlame(this.blame.view);
    }
    this.blameTimer = setTimeout(async () => {
      if (this.activeView() !== v || v.state.selection.main.head !== head) {
        return;
      }
      const doc = isDirty(b) ? v.state.doc.toString() : "";
      const info = await this.files.gitBlame(b.path, line, doc).catch(() => null);
      if (!settings().inlineBlame || this.activeView() !== v || v.state.selection.main.head !== head) {
        return;
      }
      if (!info?.committed) {
        this.clearBlame(v);
        return;
      }
      this.showBlame(v, blameText(info));
    }, 400);
  }

  showBlame(view: EditorView, text: string, line = view.state.doc.lineAt(view.state.selection.main.head).number) {
    const pane = [...this.panes.values()].find((p) => p.view === view);
    if (!pane?.buf) {
      return;
    }
    showInlineBlame(view, text);
    this.blame = {
      view,
      path: pane.buf.path,
      line,
      text,
    };
    if (pane === this.panes.get(this.active)) {
      this.emit(false);
    }
  }

  private clearBlame(view: EditorView) {
    clearInlineBlame(view);
    if (this.blame?.view !== view) {
      return;
    }
    this.blame = undefined;
    if (this.panes.get(this.active)?.view === view) {
      this.emit(false);
    }
  }

  // "shell 1", "lazygit 2": the lowest number no terminal of that name has now, so a closed one's number comes back.
  private freshTermTitle(name: string): string {
    const used = new Set(this.hidden.titles());
    for (const p of this.panes.values()) {
      if (p.term && p.title) {
        used.add(p.title);
      }
    }
    let n = 1;
    while (used.has(`${name} ${n}`)) {
      n++;
    }
    return `${name} ${n}`;
  }

  // Creates the view for pane `id`. A split passes `from`, and the new pane shows the same buffer.
  // With term, the pane runs a terminal instead.
  attach(id: number, parent: HTMLElement, from?: number, term?: TermOptions, focus = true) {
    if (term) {
      // Its own box, so a hidden terminal can move to another pane.
      const box = document.createElement("div");
      box.className = "pane-term";
      parent.append(box);
      // let: openTerminal reports its first mode before the handle exists
      let handle: TermHandle | undefined = undefined;
      handle = openTerminal(box, {
        ...term,
        onMode: (m) => this.termMode(handle, m),
        onOpenFile: (...a) => this.termLink(...a),
        onExit: () => this.termExited(handle!, term.onExit),
      });
      this.showTerm(
        id,
        parent,
        {
          term: handle,
          box,
          title: this.freshTermTitle(term.title ?? term.cmd ?? "shell"),
          cmd: term.cmd ?? "",
        },
        focus,
      );
      term.onOpen?.(handle);
      return;
    }
    const view = new EditorView({
      parent,
      state: EditorState.create({ extensions: editorExtensions() }),
      dispatchTransactions: (trs, v) => this.dispatch(id, trs, v),
    });
    historyRoute.set(view, (r) => this.historyIn(id, r));
    viewPath.set(view, () => this.panes.get(id)?.buf?.path);
    const p: Pane = { el: parent, view, buf: null, mode: "normal" };
    this.panes.set(id, p);
    if (!this.panes.has(this.active)) {
      this.active = id;
    }
    view.contentDOM.addEventListener("focus", () => this.setActive(id));
    view.contentDOM.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos !== null) {
        const { main } = view.state.selection;
        if (main.empty || pos < main.from || pos > main.to) {
          view.dispatch({ selection: { anchor: pos } });
        }
      }
      this.focus(id);
      this.onEditorMenu({ x: e.clientX, y: e.clientY }, view);
    });
    view.scrollDOM.addEventListener("scroll", () => id === this.active && this.syncScroll(id));
    const fromPane = from === undefined ? undefined : this.panes.get(from);
    if (fromPane?.buf) {
      this.show(id, fromPane.buf);
    } else if (fromPane?.viewer && fromPane.title !== SETTINGS) {
      // Settings is one page per window: a split starts empty instead of pulling it out of its pane
      this.showViewer(id, fromPane.title!);
    } else {
      this.watchMode(id);
      this.renderTabs(id);
    }
  }

  // closing: the pane goes away for good (not just swapping its content), so its tabs go too.
  // keepShell: the pane shows something else now, its terminal's shell runs on hidden (its tab brings it back).
  detach(id: number, closing = false, keepShell = false) {
    const p = this.panes.get(id);
    if (p?.buf) {
      this.steps.forget(id, p.buf);
    }
    p?.view?.destroy();
    if (p?.term && (keepShell || (closing && id > 0))) {
      this.hide(p);
    } else {
      p?.term?.dispose();
    }
    p?.viewer?.dispose();
    p?.el.querySelector(":scope > .pane-body")?.remove();
    p?.el.querySelector(":scope > .pane-term")?.remove(); // an ended terminal's box (a hidden one has moved out)
    this.panes.delete(id);
    this.diffs.refreshMarks();
    if (closing) {
      this.pushClosed(...(this.tabs.get(id) ?? []).filter((t) => !isTermTab(t)));
      this.tabs.delete(id);
      this.jumps.delete(id);
      this.alternates.delete(id);
    }
    this.checkWaits();
  }

  // Resolves once no pane shows path any more (`:q`, `:wq`, another file in its place).
  whenClosed(path: string): Promise<void> {
    return new Promise((done) => this.waits.add(path, done));
  }

  private checkWaits() {
    this.waits.check((path) => [...this.panes.values()].some((p) => (p.buf?.path ?? p.title) === path));
  }

  private pushClosed(...paths: string[]) {
    this.closed = [...this.closed.filter((p) => !paths.includes(p)), ...paths].slice(-50);
    for (const p of paths) {
      this.viewStates.delete(p); // a closed tab's zoom and pan go with it; a tab switch keeps them
    }
    // A closed file keeps its buffer for a quick reopen, but only the last KEEP_CLOSED: every one holds its document, syntax tree and undo history.
    const open = new Set([...this.tabs.values()].flat());
    const shown = new Set([...this.panes.values()].map((p) => p.buf));
    const gone = this.buffers.dropIdle(
      closedEvictions(this.closed, (p) => this.buffers.get(p)?.state.doc.length ?? 0),
      (b) => open.has(b.path) || shown.has(b) || breakpointsOf(b.state).length > 0,
    );
    for (const b of gone) {
      // opening it again is a first display: cursor, git gutter and test marks come back
      this.sourceOpened.delete(b.path);
      this.cursors[b.path] = b.state.selection.main.head;
      // it had none, an older list from the session must not return
      delete this.bps[b.path];
    }
  }

  // A commit's diff sides are snapshots: only the pair on screen stays, older ones would keep one buffer per commit.
  dropRevTabs(keep: string[]) {
    // A side still displayed in another pane (a :vsplit) keeps its tab and buffer; only the other panes forget it.
    const shown = new Set([...this.panes.values()].map((p) => (p.buf ? p.buf.path : p.title)));
    for (const [id, list] of this.tabs) {
      let removed = false;
      const pane = this.panes.get(id),
        displayed = pane ? (pane.buf?.path ?? pane.title) : undefined;
      for (const path of list.filter((p) => p.startsWith("rev://") && !keep.includes(p) && p !== displayed)) {
        list.splice(list.indexOf(path), 1);
        if (!shown.has(path)) {
          this.buffers.drop(path);
        }
        removed = true;
      }
      if (removed) {
        this.renderTabs(id);
      }
    }
  }

  // Opens the tab closed last; false if there is none.
  async reopen(): Promise<boolean> {
    const path = this.closed.pop();
    if (path) {
      await this.open(path);
    }
    return !!path;
  }

  // Where pane id is: its file and cursor.
  private spot(id: number): Spot | null {
    const p = this.panes.get(id);
    const path = p?.buf?.path ?? (p?.viewer ? p.title : undefined);
    return path ? { path, pos: p?.view?.state.selection.main.head ?? 0 } : null;
  }

  // Back (-1) or forward (1) to the file shown before; false at the end.
  async nav(d: -1 | 1): Promise<boolean> {
    const id = this.active,
      here = this.spot(id);
    const to = here && this.jumps.get(id)?.go(d, here);
    if (!to) {
      return false;
    }
    this.navigating = true;
    try {
      const opened = await this.open(to.path, id);
      if (opened === null) {
        return false;
      }
      const v = this.panes.get(opened)?.view;
      const pos = Math.min(to.pos, v?.state.doc.length ?? 0);
      v?.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    } finally {
      this.navigating = false;
    }
    return true;
  }

  // Per pane, the files it showed; the top line names them. Click or gt/gT switch, <Space>bd drops one.
  setTabs(on: boolean) {
    this.tabsOn = on;
    // the row is rebuilt from one tab: scroll to the current one again
    this.stripAt.clear();
    for (const id of this.panes.keys()) {
      this.renderTabs(id);
    }
  }

  async tabMove(d: number) {
    const list = this.tabs.get(this.active) ?? [],
      cur = this.currentTab(this.active);
    if (list.length < 2) {
      return;
    }
    const i = list.indexOf(cur ?? "");
    await this.open(list[(i + d + list.length) % list.length], this.active);
  }

  tabPaths(id = this.active): string[] {
    return [...(this.tabs.get(id) ?? [])];
  }

  // <C-^>: the file the active pane showed before this one.
  async alternateTab(): Promise<boolean> {
    const path = this.alternates.get(this.active);
    if (!path) {
      return false;
    }
    await this.open(path);
    return true;
  }

  private confirmCloseViewer(id: number): boolean {
    const p = this.panes.get(id);
    return !p?.viewer?.isDirty?.() || window.confirm("This file has unsaved changes. Close anyway?");
  }

  // Drops a file (default: the current one) from the pane's tabs and shows its neighbor. Its buffer stays loaded
  // (with its edits, breakpoints and undo history) until KEEP_CLOSED newer files were closed.
  async tabClose(path?: string, id = this.active, focus = true, remember = true) {
    const cur = this.currentTab(id);
    const list = this.tabs.get(id),
      target = path ?? cur;
    if (!target || !list || !list.includes(target)) {
      return;
    }
    if (target === cur && !this.confirmCloseViewer(id)) {
      return;
    }
    const wasActive = focus && id === this.active;
    const i = list.indexOf(target);
    list.splice(i, 1);
    if (id === PANEL && target === cur) {
      // the panel never turns into an editor: the neighbor takes the ended shell's place
      this.killTerm(id);
      this.panes.get(id)!.el.querySelector(":scope > .pane-term")?.remove();
    } else if (isTermTab(target)) {
      // A terminal's tab ends its shell: the shown one with its pane's content, a hidden one with its box.
      if (target === cur) {
        this.replace(id);
      } else {
        this.hidden.kill(target.slice(TERM.length));
      }
    } else if (remember) {
      this.pushClosed(target);
    }
    if (target !== cur) {
      return this.renderTabs(id);
    }
    const next = list[Math.min(i, list.length - 1)];
    if (next) {
      await this.open(next, id, false, wasActive);
    } else {
      this.onTermExit(id);
      this.renderTabs(id);
    } // the last tab closes its pane, unless it is the only one
  }

  // The tab the pane shows: a file, a viewer's file or "term://title".
  currentTab(id: number): string | undefined {
    const p = this.panes.get(id);
    return p?.buf?.path ?? (p?.viewer ? p.title : p?.term ? `${TERM}${p.title}` : undefined);
  }

  private addTab(id: number, path: string) {
    const list = this.tabs.get(id) ?? [];
    if (!list.includes(path)) {
      list.push(path);
    }
    this.tabs.set(id, list);
    this.renderTabs(id);
  }

  // In a preview's bar: the color behind the component, and back to none.
  private renderBackground(bar: HTMLElement, id: number, preview: boolean) {
    const viewer = this.panes.get(id)?.viewer;
    let pick = bar.querySelector<HTMLInputElement>(":scope > .tab-bg");
    let none = bar.querySelector<HTMLButtonElement>(":scope > .tab-bg-none");
    if (!preview || !viewer?.background) {
      pick?.remove();
      none?.remove();
      return;
    }
    if (!pick || !none) {
      pick = Object.assign(document.createElement("input"), { type: "color", className: "tab-bg", title: "Background color" });
      pick.setAttribute("aria-label", "Background color");
      none = Object.assign(document.createElement("button"), { type: "button", className: "tab-bg-none", textContent: "⌀" });
      none.title = "Transparent background";
      none.setAttribute("aria-label", "Transparent background");
      bar.append(pick, none);
    }
    const [input, reset] = [pick, none];
    const show = (color: string) => {
      input.value = color || "#ffffff";
      input.toggleAttribute("data-unset", !color);
      reset.hidden = !color;
    };
    const set = (color: string) => show(this.panes.get(id)!.viewer!.background!(color));
    input.oninput = () => set(input.value);
    reset.onclick = () => set("");
    show(viewer.background());
  }

  // Pane `id`, a Live Preview, shows another component: its tab is replaced, the focus stays.
  swapLive(id: number, file: string, fresh = false) {
    // a new split starts with a copy of the code: beside the preview it would be a second tab of the same name
    this.tabs.set(id, fresh ? [] : (this.tabs.get(id) ?? []).filter((t) => !t.startsWith(COMPONENT)));
    this.showViewer(id, COMPONENT + file, false);
  }

  private isLive(id: number) {
    return !!this.currentTab(id)?.startsWith(COMPONENT);
  }

  // The code beside a preview: the editor used last, which can be the pane that has turned into the preview since.
  private codePane(terminals = false) {
    const code = (id: number) =>
      id > 0 && this.panes.has(id) && !this.away.has(id) && !this.isLive(id) && (terminals || !this.panes.get(id)!.term);
    return code(this.lastEditor) ? this.lastEditor : ([...this.panes.keys()].find(code) ?? 0);
  }

  // The button at the top right of a Markdown or SVG pane: rendered view and source.
  private renderToggle(id: number, p: Pane) {
    const path = this.currentTab(id) ?? "";
    const isPrev = path.startsWith(PREVIEW);
    const clean = isPrev ? path.slice(PREVIEW.length) : path;
    let btn = p.el.querySelector<HTMLElement>(":scope > .render-toggle");
    // a component gets the same button, which opens its Live Preview
    const live = isComponentFile(path) && hasComponent(path, p.view?.state.doc.toString() ?? "");
    if (btn && btn.classList.contains("live-toggle") !== live) {
      btn.remove();
      btn = null;
    }
    if (live) {
      if (!btn) {
        const open = this.toggleButton(p, "render-toggle live-toggle", "Live Preview");
        open.addEventListener("mousedown", (e) => {
          e.preventDefault();
          this.setActive(id);
          this.onLivePreview(this.currentTab(id)!);
        });
      }
      return;
    }
    if (
      (!isPrev && (path.includes("://") || path.startsWith("/"))) ||
      (!/\.(md|svg|html|htm|ipynb)$/i.test(clean) && !diagramKind(clean))
    ) {
      return void btn?.remove();
    }
    if (btn) {
      return;
    }
    btn = this.toggleButton(p, "render-toggle", "Rendered view / source", "Toggle rendered view and source");
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.setActive(id);
      this.toggleRendered();
    });
  }

  private toggleButton(p: Pane, className: string, title: string, label = title) {
    const btn = Object.assign(document.createElement("button"), { type: "button", className, title });
    btn.setAttribute("aria-label", label);
    btn.tabIndex = -1;
    showPress(btn);
    p.el.append(btn);
    return btn;
  }

  // The top line names the files of the pane in use; every pane keeps its own name for splits (CSS hides a single one).
  // the tab the row was last scrolled to: other redraws leave the user's own scrolling alone
  private stripAt = new Map<number, string>();
  // Side by side panes on the top edge each get their own group of tabs in the title bar, like editor groups in VS Code.
  setStrips(list: { id: number; w: number }[]) {
    if (JSON.stringify(list) !== JSON.stringify(this.strips)) {
      this.strips = list;
      this.renderStrip();
    }
  }
  private stripIds() {
    return this.strips.length > 1 ? this.strips.map((s) => s.id) : [this.stripPane()];
  }
  // A focused pane that is not on the top edge has no group in the title bar: its tabs go in a bar at the top of the pane.
  private lowerPane() {
    const id = this.stripPane();
    return this.strips.length > 1 && !this.strips.some((s) => s.id === id) && this.panes.has(id) ? id : 0;
  }

  setTabHost(el: HTMLElement | null) {
    this.tabHost = el;
    this.stripRO?.disconnect();
    this.renderStrip();
  }

  private stripRO?: ResizeObserver;
  // Each group sits exactly over its pane, so the border between two panes runs up through the title bar like in VS Code.
  private placeBars() {
    const host = this.tabHost;
    if (!host || this.strips.length < 2) {
      return;
    }
    const h = host.getBoundingClientRect();
    for (const bar of host.querySelectorAll<HTMLElement>(":scope > .tabbar")) {
      const el = this.panes.get(Number(bar.dataset.group))?.el;
      if (!el) {
        continue;
      }
      const r = el.getBoundingClientRect();
      const left = Math.max(r.left, h.left) - h.left;
      bar.style.left = `${left}px`;
      bar.style.width = `${Math.max(0, Math.min(r.right, h.right) - h.left - left)}px`;
    }
    if (typeof ResizeObserver !== "undefined" && !this.stripRO) {
      this.stripRO = new ResizeObserver(() => this.placeBars());
      this.stripRO.observe(host);
      for (const id of this.strips.map((x) => x.id)) {
        const parent = this.panes.get(id)?.el.parentElement;
        if (parent) {
          this.stripRO.observe(parent);
        }
      }
    }
  }

  private renderTabs(id: number) {
    const p = this.panes.get(id);
    if (!p) {
      return;
    }
    if (id === PANEL) {
      this.onPanelTabs(this.tabPaths(id), this.currentTab(id));
    }
    this.renderToggle(id, p);
    this.renderPaneName(id, p);
    if (this.stripIds().includes(id) || id === this.lowerPane() || this.isLive(id)) {
      this.renderStrip();
    }
  }

  // The panel has no files of its own: the top line stays with the editor used last.
  private stripPane() {
    return this.active > 0 && !this.isLive(this.active) ? this.active : this.codePane(true);
  }

  private tabLabel(path: string): string {
    if (isTermTab(path)) {
      return path.slice(TERM.length);
    }
    if (path.startsWith(BROWSER)) {
      return path.slice(BROWSER.length);
    }
    if (isPage(path)) {
      return PAGES[path];
    }
    return path.slice(path.lastIndexOf("/") + 1);
  }

  private renderPaneName(id: number, p: Pane) {
    if (id <= 0) {
      return;
    }
    let el = p.el.querySelector<HTMLElement>(":scope > .pane-name");
    if (!el) {
      el = Object.assign(document.createElement("div"), { className: "pane-name" });
      p.el.prepend(el);
    }
    const cur = this.currentTab(id);
    const label = Object.assign(document.createElement("span"), {
      className: "pane-label",
      textContent: cur ? this.tabLabel(cur) : "[No Name]",
      title: cur ?? "",
    });
    const bufPath = cur?.startsWith(PREVIEW)
      ? cur.slice(PREVIEW.length)
      : cur?.startsWith(COMPONENT)
        ? cur.slice(COMPONENT.length)
        : cur;
    const b = bufPath === undefined ? undefined : this.buffers.get(bufPath);
    if (b && isDirty(b)) {
      label.append(Object.assign(document.createElement("span"), { className: "dirty", title: "Modified" }));
    }
    label.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.focus(id);
      if (cur) {
        startDrag(e, cur, id, isTermTab(cur) ? cur.slice(TERM.length) : undefined);
      }
    });
    label.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (cur) {
        this.onTabMenu({ x: e.clientX, y: e.clientY }, cur, id);
      }
    });
    const x = Object.assign(document.createElement("span"), { className: "tab-close", title: "Close pane" });
    x.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.confirmCloseViewer(id)) {
        this.onPaneClose(id);
      }
    });
    el.replaceChildren(label, x);
  }

  private renderStrip() {
    const host = this.tabHost;
    if (!host) {
      return;
    }
    const ids = this.stripIds().filter((id) => this.panes.has(id));
    const multi = this.strips.length > 1;
    // the focused lower pane, and a preview that has no group up there, focused or not
    // With only previews beside it, the code pane's files are in the title bar anyway: no second name line for it.
    const real = [...this.panes.keys()].filter((id) => id > 0);
    const alone = real.some((id) => this.isLive(id)) && real.every((id) => ids.includes(id) || this.isLive(id));
    const inTitle = multi || alone ? ids : [];
    const lower = new Set([this.lowerPane(), ...[...this.panes.keys()].filter((id) => this.isLive(id) && !inTitle.includes(id))]);
    lower.delete(0);
    const old = [...host.querySelectorAll<HTMLElement>(":scope > .tabbar")];
    const kept = ids.map((id) => this.renderBar(host, id, old, multi));
    old.filter((b) => !kept.includes(b)).forEach((b) => b.remove());
    // moving a bar that is in place would reset the scroll of its row
    kept.forEach((b, i) => host.children[i] !== b && host.insertBefore(b, host.children[i] ?? null));
    // the pane's own name line is the group's job now
    for (const [id, p] of this.panes) {
      // an attribute, not a class: React rewrites the class when the focus moves
      p.el.toggleAttribute?.("data-strip", inTitle.includes(id) || lower.has(id));
      if (!lower.has(id)) {
        p.el.querySelector(":scope > .tabbar.pane-bar")?.remove();
      }
    }
    for (const id of lower) {
      const own = this.panes.get(id)!.el;
      const bar = this.renderBar(own, id, [...own.querySelectorAll<HTMLElement>(":scope > .tabbar.pane-bar")], false, true);
      if (bar.parentElement !== own) {
        own.prepend(bar);
      }
    }
    this.placeBars();
  }

  private renderBar(host: HTMLElement, id: number, old: HTMLElement[], multi: boolean, own = false): HTMLElement {
    const all = this.tabs.get(id) ?? [];
    const open = this.currentTab(id);
    // With the tab bar switched off the line still says which file this is.
    // a snapshot side is its own view: just its tab, not the files that were open in that pane
    const shown = this.tabsOn && !diffSide(open ?? "") && !parseRev(open ?? "") ? all : all.filter((t) => t === open);
    // the bar stays without tabs too: its + is always there
    let bar = old.find((b) => b.dataset.group === String(id)) ?? (multi ? undefined : old[0]);
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "tabbar";
      bar.setAttribute("role", "tablist");
    }
    bar.dataset.group = String(id); // not data-pane: that marks the panes themselves
    if (!multi) {
      bar.style.left = bar.style.width = "";
    }
    bar.classList.toggle("group", multi);
    bar.classList.toggle("pane-bar", own);
    bar.classList.toggle("on", id === this.stripPane());
    const plus = Object.assign(document.createElement("button"), {
      type: "button",
      className: "tab-plus",
      title: "New file, folder or terminal",
      textContent: "+",
    });
    plus.setAttribute("aria-label", "New");
    plus.tabIndex = -1;
    plus.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.onPlus(plus.getBoundingClientRect(), id);
    });
    const cur = open;
    // a comparison names the file once, on the file's side; the snapshot sides only say which version they are
    const compared = new Map<string, string>();
    for (const i of this.panes.keys()) {
      const d = diffSide(this.currentTab(i) ?? "");
      if (d) {
        compared.set(d.real, d.stage ? "RESULT" : "WORKING");
      }
    }
    const dirs = tabDirs(shown.filter((t) => !isTermTab(t) && !t.startsWith(BROWSER) && !isPage(t)));
    // many tabs scroll in their own row, the + stays
    let strip = bar.querySelector<HTMLElement>(":scope > .tab-strip");
    if (!strip) {
      const row = Object.assign(document.createElement("div"), { className: "tab-strip" });
      // A mouse wheel only turns up and down. Sideways scrolls natively; up/down is added when it is the larger part.
      row.addEventListener("wheel", (e) => (row.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : 0), {
        passive: true,
      });
      strip = row;
    }
    strip.replaceChildren(
      ...shown.map((path) => {
        const term = isTermTab(path);
        const web = path.startsWith(BROWSER);
        const isLive = path.startsWith(COMPONENT);
        const isPreview = path.startsWith(PREVIEW) || isLive;
        const active = path === cur,
          slash = term || web || isPreview || isPage(path) || path.startsWith("rev://") ? -1 : path.lastIndexOf("/");
        const t = document.createElement("button");
        t.type = "button";
        t.className = active ? "tab active" : "tab";
        t.setAttribute("role", "tab");
        t.setAttribute("aria-selected", String(active));
        t.title = path;
        const name = Object.assign(document.createElement("span"), { className: "tab-name" });
        const diff = diffSide(path),
          rev = parseRev(path);
        const real = diff
          ? diff.real
          : rev
            ? rev.file
            : isPreview
              ? path.slice(isLive ? COMPONENT.length : PREVIEW.length)
              : path;
        const headSlash = diff || rev || isPreview ? real.lastIndexOf("/") : slash;
        if (diff || rev) {
          const badge = document.createElement("span");
          badge.className = "tab-head-badge";
          // a commit side shows the short hash, with its ^ on the parent's side
          badge.textContent = diff ? diff.side : rev!.rev.replace(/^([0-9a-f]{7})[0-9a-f]*/, "$1");
          // a snapshot side keeps its version badge only; a commit's sides have no working tab that names the file
          name.append(badge, ...(rev ? [real.slice(headSlash + 1)] : []));
        } else if (isPreview) {
          const badge = document.createElement("span");
          badge.className = "tab-preview-badge";
          badge.textContent = "BROWSER";
          const base = Object.assign(document.createElement("span"), {
            className: "base",
            textContent: real.slice(headSlash + 1),
          });
          name.append(...(isLive ? [base] : [badge, base]));
        } else if (active && compared.has(path)) {
          const badge = Object.assign(document.createElement("span"), {
            className: "tab-head-badge",
            textContent: compared.get(path),
          });
          name.append(badge, path.slice(slash + 1));
        } else if (dirs.get(path)) {
          name.append(
            Object.assign(document.createElement("span"), { className: "dir", textContent: dirs.get(path) }),
            path.slice(slash + 1),
          );
        } else if (isPage(path)) {
          name.textContent = PAGES[path];
        } else {
          name.textContent = term
            ? path.slice(TERM.length)
            : web
              ? path.slice(BROWSER.length)
              : isPreview
                ? real.slice(headSlash + 1)
                : path.slice(slash + 1);
        }
        if (term) {
          t.classList.add("term");
        }
        t.append(name);
        // a revision side is a read-only snapshot: the workspace file with the same name is another buffer
        const b = diff || rev ? undefined : this.buffers.get(real);
        if (b && isDirty(b)) {
          t.append(Object.assign(document.createElement("span"), { className: "dirty", title: "Modified" }));
        }
        const x = Object.assign(document.createElement("span"), { className: "tab-close", title: "Close" });
        x.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          void this.tabClose(path, id);
        });
        t.append(x);
        t.tabIndex = -1;
        t.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          this.onTabMenu({ x: e.clientX, y: e.clientY }, path, id);
        });
        // Middle click closes, like in a browser.
        t.addEventListener("mousedown", (e) => {
          e.preventDefault();
          startDrag(e, path, id, term ? path.slice(TERM.length) : undefined);
          void (e.button === 1 ? this.tabClose(path, id) : this.open(path, id));
        });
        return t;
      }),
    );
    // the row stays where it is: taking it out of the bar would scroll it back to the start
    if (strip.parentElement !== bar) {
      bar.replaceChildren(strip);
    }
    bar.querySelectorAll(":scope > .tab-plus, :scope > .pane-close").forEach((el) => el.remove());
    // no + on either side of a comparison: it is one view, not a place for new files
    // nor in a preview's bar, which only ever holds the preview
    const preview = !!cur?.startsWith(COMPONENT);
    if (!preview && !diffSide(cur ?? "") && !parseRev(cur ?? "") && !compared.has(cur ?? "")) {
      bar.append(plus);
    }
    if ((multi || own) && !preview) {
      // the pane's own name line is hidden, so closing the pane lives here
      const x = Object.assign(document.createElement("button"), { type: "button", className: "pane-close", title: "Close pane" });
      x.tabIndex = -1;
      x.addEventListener("mousedown", (e) => {
        e.preventDefault();
        if (this.confirmCloseViewer(id)) {
          this.onPaneClose(id);
        }
      });
      bar.append(x);
    }
    const viewer = this.panes.get(id)?.viewer;
    this.renderBackground(bar, id, preview);
    const had = bar.querySelector<HTMLButtonElement>(":scope > .tab-props");
    if (!preview || !viewer?.props) {
      had?.remove();
    } else {
      const props =
        had ?? Object.assign(document.createElement("button"), { type: "button", className: "tab-props", textContent: "{ }" });
      props.title = "Props";
      props.setAttribute("aria-label", "Props");
      props.setAttribute("aria-expanded", String(viewer.props()));
      props.onmousedown = (e) => e.preventDefault();
      props.onclick = () => props.setAttribute("aria-expanded", String(this.panes.get(id)!.viewer!.props!(true)));
      // moving it would drop the keyboard focus
      if (!had) {
        showPress(props);
        bar.append(props);
      }
    }
    // two panes can show the same file, each with its own row
    const at = `${id}\0${cur}`;
    if (at !== this.stripAt.get(id)) {
      this.stripAt.set(id, at);
      strip.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    return bar;
  }

  focus(id: number) {
    // a file that finished loading after its workspace was left must not pull the view back
    if (this.away.has(id)) {
      return;
    }
    const p = this.panes.get(id);
    if (p?.view) {
      p.view.focus();
    } else if (p?.viewer) {
      p.viewer.focus();
    } else {
      p?.term?.focus();
    }
    this.setActive(id);
  }

  // The folder the terminal in pane id reported with OSC 7, "" if it isn't one or hasn't said.
  // A path:line:col click in any terminal, resolved against the directory its output came from.
  termLink = (path: string, line: number, col?: number, cwd?: string) =>
    this.onTermLink?.(resolveLink(path, cwd ?? "", this.root), path, line, col);
  termCwd(id = this.active) {
    return this.panes.get(id)?.term?.cwd() ?? "";
  }
  // The terminal whose title starts with `name`: in a pane (pane set) or hidden (a tab of some pane).
  termTitled(name: string): { title: string; pane?: number } | null {
    for (const [pane, p] of this.panes) {
      if (p.term && p.title?.startsWith(name)) {
        return { title: p.title, pane };
      }
    }
    const title = this.hidden.titles().find((t) => t.startsWith(name));
    return title ? { title } : null;
  }
  termTitle(id: number) {
    return this.panes.get(id)?.title ?? "";
  }
  isTerm(id = this.active) {
    return !!this.panes.get(id)?.term;
  }

  // Returns the pane showing path, or having it as a tab, or null if not open.
  findPaneWithPath(path: string): number | null {
    for (const [id, p] of this.panes) {
      if (this.away.has(id)) {
        continue;
      }
      const pPath = this.pathOf(id);
      if (
        pPath === path ||
        p.buf?.path === path ||
        p.title === path ||
        p.title === PREVIEW + path ||
        (this.tabs.get(id) ?? []).includes(path)
      ) {
        return id;
      }
    }
    return null;
  }

  viewOf(id: number): EditorView | null {
    return this.panes.get(id)?.view ?? null;
  }

  allPanes(): { id: number; path: string | null }[] {
    const res: { id: number; path: string | null }[] = [];
    for (const [id, p] of this.panes) {
      res.push({ id, path: p.buf?.path ?? null });
    }
    return res;
  }

  // An editor pane with no file and no text: a new terminal takes it over instead of splitting.
  isEmpty(id = this.active) {
    const p = this.panes.get(id);
    return !!p?.view && !p.buf && !this.hasUnnamedText(id);
  }

  // Text typed into a [No Name] pane is nowhere else (no buffer, swap or name for :w): nothing may drop it unasked.
  hasUnnamedText(id = this.active) {
    const p = this.panes.get(id);
    return !!p?.view && !p.buf && p.view.state.doc.length > 0;
  }

  anyUnnamedText() {
    return [...this.panes.keys()].some((id) => this.hasUnnamedText(id));
  }

  // Says so itself instead of throwing: many callers of open() don't catch, and they all take null for "nothing opened".
  private keepUnnamed(id: number) {
    const keep = this.hasUnnamedText(id);
    if (keep) {
      notify.fail("Unsaved text in [No Name]: open the file in another pane, or :e! <file> discards it");
    }
    return keep;
  }

  // Swaps what pane id shows: a terminal, or an empty editor without term.
  replace(id: number, term?: TermOptions, keepShell = false) {
    const p = this.panes.get(id);
    if (!p) {
      return;
    }
    const wasActive = id === this.active;
    this.detach(id, false, keepShell);
    this.attach(id, p.el, undefined, term);
    if (wasActive) {
      this.focus(id);
    }
  }

  // Vim is between commands (no count, operator or partial keys), so a key may start a leader sequence.
  vimIdle(id = this.active): boolean {
    if (!isVim()) {
      return false;
    }
    return vimIdleIn(this.panes.get(id)?.view);
  }

  // Toggles Vim modal editing on or off across all open editors.
  toggleVim(): boolean {
    return this.setVim(!isVim());
  }

  // Turns Vim modal editing on or off across all open editors.
  setVim(next: boolean): boolean {
    setVim(next);
    this.settingsChanged();
    for (const p of this.panes.values()) {
      if (p.view) {
        p.mode = next ? "normal" : "standard";
      }
    }
    this.emit();
    return next;
  }

  // Runs a line like "w" or "%s/a/b/" in the active editor, as Vim's command line would.
  ex(line: string) {
    // Settings has no editor of its own here: the lines that are commands still work (:w, :qa, :wq)
    if (this.currentTab(this.active) === SETTINGS) {
      if (!runExAlias(line)) {
        notify.fail(`Not in Settings: :${line}`);
      }
      return;
    }
    runEx(this.panes.get(this.active)?.view, line);
  }

  // Ctrl-\ Ctrl-n in the active terminal.
  termNormal() {
    this.panes.get(this.active)?.term?.setMode("normal");
  }

  // The link target under the active editor's cursor (gx, gf).
  linkAtCursor(): string | null {
    const v = this.panes.get(this.active)?.view;
    return v ? linkAt(v.state, v.state.selection.main.head) : null;
  }

  // The active editor's cursor line, 1-based.
  cursorLine(): number | null {
    const v = this.panes.get(this.active)?.view;
    return v ? v.state.doc.lineAt(v.state.selection.main.head).number : null;
  }

  // Markdown source and preview (the same buffer, one pane in the reading view) keep the same line at the top.
  // Diff split pairs (head://<path> and <path>, or rev:// at a commit and at its parent) stay synchronized.
  // Only the active pane leads, so the scroll it causes in the other one doesn't come back.
  syncScroll(id: number) {
    const v = this.panes.get(id)?.view,
      b = this.panes.get(id)?.buf;
    if (!v || !b) {
      return;
    }
    for (const o of this.panes.values()) {
      if (!o.view || o.view === v) {
        continue;
      }
      if (o.buf === b && isReading(o.view.state) !== isReading(v.state)) {
        o.view.dispatch({ effects: v.scrollSnapshot() });
      } else {
        this.diffs.follow(v, b, o);
      }
    }
  }

  // Reading view in the active editor; false if it isn't a Markdown file.
  toggleReading(id = this.active): boolean {
    const v = this.panes.get(id)?.view;
    return !!v && toggleReading(v) !== null;
  }

  // Returns whether the pane's editor is currently showing Markdown in reading view.
  isReading(id = this.active): boolean {
    const v = this.panes.get(id)?.view;
    return !!v && isReading(v.state);
  }

  // A pane that shows a file without its editor: the reading view or a mounted viewer (SVG, HTML, image). Such a pane
  // can be closed without a dirty check; an editor pane that merely sits where a preview once was cannot.
  isPreview(id = this.active): boolean {
    const p = this.panes.get(id);
    return !!p && (p.mode === "view" || (!!p.view && isReading(p.view.state)));
  }

  // Rendered view and source: Markdown's reading view, SVG and diagram image viewer/text, or HTML browser preview/source. False for other files.
  toggleRendered(): boolean {
    const p = this.panes.get(this.active),
      path = this.currentTab(this.active);
    if (!path) {
      return false;
    }
    const to = toggleTarget(path, !!p?.viewer);
    if (to.to === "reading") {
      return this.toggleReading();
    }
    if (to.to === "source") {
      void this.open(to.path, this.active, true);
    } else {
      this.showViewer(this.active, to.path);
    } // shows the file on disk, unsaved edits stay in the buffer
    return true;
  }

  toggleSpellcheck(): boolean | null {
    const v = this.activeView();
    if (!v) {
      return null;
    }
    const cur = v.contentDOM.getAttribute("spellcheck") === "true";
    const next = !cur;
    v.dispatch({ effects: spellchecking.reconfigure(next ? spellcheckAttr : noSpellcheckAttr) });
    return next;
  }

  current(): Buffer | null {
    return this.panes.get(this.active)?.buf ?? null;
  }

  // From a terminal pane, the file opens in the editor pane used last. Images and the like open in a viewer.
  async open(path: string, into?: number, source = false, focus = true): Promise<number | null> {
    let id = into ?? this.active;
    if (path.startsWith("term://")) {
      if (this.keepUnnamed(id)) {
        return null;
      }
      const before = this.currentTab(id);
      const at = this.unhide(path.slice("term://".length), id, focus);
      if (before && before !== path) {
        this.alternates.set(at, before);
      }
      return at;
    }
    // a file picked while the preview has the focus belongs to the code, not into the low pane
    if (into === undefined && this.isLive(id) && !path.startsWith(COMPONENT) && this.codePane()) {
      id = this.codePane();
    }
    const usable = (p?: Pane) => !!(p?.view || p?.viewer);
    // A terminal in a pane with file tabs gives way to the file; one in a pane of its own sends it to the editor used last.
    const keepsFiles = (this.tabs.get(id) ?? []).some((t) => !isTermTab(t));
    // With no editor pane at all, the file opens beside the terminal, as a tab of its pane.
    if (this.isTerm(id) && !keepsFiles) {
      const here = (n: number) => !this.away.has(n) && usable(this.panes.get(n));
      id = here(this.lastEditor) ? this.lastEditor : ([...this.panes.keys()].find(here) ?? id);
    }
    if (!usable(this.panes.get(id)) && !this.isTerm(id)) {
      throw new Error("No editor pane, split one off with :vsplit");
    }
    if (this.keepUnnamed(id)) {
      return null;
    }
    const shown = this.currentTab(id);
    const rememberAlternate = () => {
      if (shown && shown !== path) {
        this.alternates.set(id, shown);
      }
    };
    const from = this.spot(id);
    if (from && from.path !== path && !this.navigating) {
      if (!this.jumps.has(id)) {
        this.jumps.set(id, new Jumps());
      }
      this.jumps.get(id)!.push(from);
    }
    // Whatever resolves last must not win: the newest open for this pane is the one to show.
    const gen = (this.opens.get(id) ?? 0) + 1;
    this.opens.set(id, gen);
    const current = () => this.opens.get(id) === gen;
    // A commit's side is a snapshot for the diff, never a rendered viewer: a tab click must not turn it into one.
    if (!source && !path.startsWith("rev://") && viewerFor(path)) {
      // A viewer that holds edits in memory must stay mounted on a tab click (image, PDF); a browser keeps its page.
      // An HTML preview refreshes by remounting on purpose, so it stays out.
      const here = this.panes.get(id);
      const keepsMount =
        path.startsWith(BROWSER) ||
        path.startsWith(COMPONENT) ||
        isPage(path) ||
        ["image", "pdf", "notebook"].includes(viewerFor(path)!.id);
      if (here?.viewer && here.title === path && keepsMount) {
        if (focus) {
          this.focus(id);
        }
        return id;
      }
      if (path.startsWith(PREVIEW)) {
        const clean = path.slice(PREVIEW.length);
        if (!this.buffers.get(clean)) {
          await this.buffers.open(clean).catch(() => {});
        }
        if (!current() || !this.panes.has(id)) {
          return null;
        }
      }
      rememberAlternate();
      this.showViewer(id, path, focus);
      return id;
    }
    if (path.startsWith(DOCS)) {
      const { docText } = await import("../docs/docsData");
      await this.buffers.virtual(path, docText(path));
      if (!current() || !this.panes.has(id)) {
        return null;
      }
    }
    const b = await this.buffers.open(path);
    // the pane may have been closed, or opened another file, while the file (or the docs chunk) was loading
    if (!this.panes.has(id) || !current()) {
      return null; // the newer open for this pane does the first-display work (HEAD, breakpoints, cursor)
    }
    if (this.keepUnnamed(id)) {
      return null; // typed while the file was loading
    }
    // Only now: a superseded open must not have consumed "first display", which would rob the winner of its state.
    const firstDisplay = !this.sourceOpened.has(path);
    this.sourceOpened.add(path);
    // not awaited here: HEAD doesn't hold up the file showing
    const head = firstDisplay ? this.loadHead(path) : undefined;
    if (firstDisplay) {
      this.shownResults.delete(path);
      this.pushResults(path);
      const lines = this.bps[path];
      if (lines?.length) {
        b.state = b.state.update({ effects: setBreakpointLines.of(lines) }).state;
      }
    }
    if (this.panes.get(id)!.viewer || this.isTerm(id)) {
      if (this.panes.get(id)?.viewer?.isDirty?.() && !this.confirmCloseViewer(id)) {
        return null;
      }
      this.replace(id, undefined, true);
    } // back to an editor
    rememberAlternate();
    this.show(id, b, focus);
    const at = this.cursors[path],
      v = this.panes.get(id)!.view!;
    if (firstDisplay && at !== undefined) {
      const pos = Math.min(at, v.state.doc.length);
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    }
    if (path.startsWith(DOCS) && !isReading(v.state)) {
      toggleReading(v); // docs always read rendered, like a help page
    } else if (extOf(path) === "md" && !diffSide(path) && !path.startsWith("rev://")) {
      // head://, idx:// and rev:// are sides of a diff split, which the reading view would hide
      const mode = settings().markdownReadingMode;
      if (mode === "always") {
        if (!isReading(v.state)) {
          toggleReading(v);
        }
      } else if (mode === "smart") {
        const timeoutSec = settings().markdownReadingTimeout ?? 300;
        const nowMs = Date.now();
        const fileMtimeMs = b.mtime > 0 ? b.mtime / 1000 : 0;
        const lastEditMs = this.lastEdits.get(path) ?? 0;
        const lastActiveMs = Math.max(fileMtimeMs, lastEditMs);
        const ageSec = lastActiveMs > 0 ? (nowMs - lastActiveMs) / 1000 : 0;
        // Brand new/unsaved file (mtime === 0) or recently edited (< timeout): stay in editor mode.
        // Existing file opened fresh after inactivity (ageSec >= timeout): open in reading mode!
        if (firstDisplay && fileMtimeMs > 0 && ageSec >= timeoutSec) {
          // The reading view would hide the Git changes, so it waits for HEAD. Awaited, so that it can't land on top
          // of what the caller does next (the Git panel's diff).
          const doc = v.state.doc;
          await head;
          if (!this.panes.has(id) || !current()) {
            return null;
          }
          const untouched = this.panes.get(id)?.buf === b && v.state.doc === doc && !isDiffing(v.state);
          if (untouched && !isReading(v.state) && !differsFromHead(v.state)) {
            toggleReading(v);
          }
        }
      }
    }
    return id;
  }

  showViewer(id: number, path: string, focus = true) {
    // one page per window: it moves, so no other pane keeps a tab that would stay empty
    if (path === SETTINGS) {
      for (const other of [...this.tabs.keys()]) {
        if (other !== id && this.tabPaths(other).includes(SETTINGS)) {
          void this.tabClose(SETTINGS, other, false, false);
        }
      }
    }
    const existing = this.panes.get(id);
    if (existing?.viewer && existing.title !== path && existing.viewer.isDirty?.() && !this.confirmCloseViewer(id)) {
      return;
    }
    const el = existing!.el;
    this.detach(id, false, this.isTerm(id));
    const p: Pane = { el, buf: null, mode: "view", title: path };
    this.panes.set(id, p);
    // Viewers fill a body box, so the tab bar can sit above them.
    const body = document.createElement("div");
    body.className = "pane-body";
    el.append(body);
    p.viewer = mountViewer(body, path, {
      wsId: this.wsId,
      buffers: this.buffers,
      states: this.viewStates,
      onStatus: () => id === this.active && this.emit(),
      onHeight: (px) => this.onPreviewHeight(id, px + el.offsetHeight - body.offsetHeight),
      onNavigate: (address) => this.browserNavigated(id, address),
      startPreview: (file) => this.files.previewStart(file),
      saveNew: (dir, name, data) => this.saveNew(dir, name, data),
      readText: async (file) => {
        const f = await this.files.readText(file);
        return { content: f.content, mtime: f.mtime };
      },
      writeText: (file, content, expectedMtime) => this.files.writeText(file, content, expectedMtime),
    });
    if (!this.watched.has(el)) {
      this.watched.add(el);
      el.addEventListener("focusin", () => this.setActive(id));
    }
    if (!path.startsWith(BROWSER) && !path.startsWith(PREVIEW) && !path.startsWith(COMPONENT) && !isPage(path)) {
      this.touch(path);
    } // an address isn't a recent file
    this.addTab(id, path);
    if (focus) {
      this.focus(id);
    }
  }

  // A browser tab follows the address it navigated to: its path is that address, so a changed port stays in the
  // tab, the session and the reopened page instead of falling back to the URL the tab was opened with.
  browserNavigated(id: number, address: string) {
    const p = this.panes.get(id);
    const to = BROWSER + address;
    if (!p?.viewer || !p.title || !p.title.startsWith(BROWSER) || p.title === to) {
      return;
    }
    const from = p.title;
    p.title = to;
    rememberBrowse(address);
    followAddress(this.tabs.get(id), from, to);
    // Only the navigating pane's own alternate follows the address: other panes' alternates and the closed
    // list are independent histories and keep the addresses they had.
    if (this.alternates.get(id) === from) {
      this.alternates.set(id, to);
    }
    this.renderTabs(id);
    this.emit();
  }

  // Pictures dropped from the Finder on a Markdown file: copied to assets/ next to it, linked at the cursor.
  async dropImages(paths: string[]): Promise<void> {
    const file = this.activePath();
    const view = this.activeView();
    if (!file || !view || view.state.readOnly || extOf(file) !== "md") {
      return;
    }
    const dir = file.slice(0, file.lastIndexOf("/") + 1);
    const links: string[] = [];
    for (const p of paths) {
      // spaces and brackets would end the link early
      const name = p.slice(p.lastIndexOf("/") + 1).replace(/[\s()[\]]+/g, "-");
      try {
        const saved = await this.saveNew(`${dir}assets/`, name, await backend.readBase64(p));
        links.push(`![](${saved.slice(dir.length)})`);
      } catch (e) {
        notify.fail(`Picture not added: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (links.length && !view.state.readOnly) {
      const at = view.state.selection.main;
      view.dispatch({ changes: { from: at.from, to: at.to, insert: links.join("\n") } });
    }
  }

  // A viewer's edited copy (an image or a PDF) goes next to the original as a new file: an existing one is never replaced.
  async saveNew(dir: string, name: string, data: Bytes): Promise<string> {
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name,
      ext = dot > 0 ? name.slice(dot) : "";
    for (let n = 1; n <= 50; n++) {
      const path = dir + (n === 1 ? name : `${stem}-${n}${ext}`);
      try {
        await this.files.writeNew(path, data);
        return path;
      } catch (e) {
        if (!/exist/i.test(String(e))) {
          // The status line names the file, not the whole disk path the backend reports.
          const msg = e instanceof Error ? e.message : String(e);
          throw new Error(this.root ? msg.split(this.root + "/").join("") : msg);
        }
      }
    }
    throw new Error(`no free name for ${name}`);
  }

  // Opens path with the cursor at line (1-based) and col (UTF-16 units), centered: quickfix jumps.
  async openAt(path: string, line: number, col: number) {
    const opened = await this.open(path);
    if (opened === null) {
      return;
    }
    const v = this.panes.get(opened)?.view;
    if (!v) {
      return;
    }
    const pos = cursorAt(v.state.doc, line, col);
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  }

  // Changes a buffer like typing would (other panes follow, undo works), loading it first if needed.
  async edit(path: string, changes: { from: number; to: number; insert: string }[]) {
    const b = await this.buffers.open(path);
    const pane = [...this.panes.values()].find((p) => p.buf === b);
    if (pane?.view) {
      pane.view.dispatch({ changes, userEvent: "input.replace" });
    } else {
      b.state = b.state.update({ changes, userEvent: "input.replace" }).state;
    }
    this.emit();
    return b;
  }

  // A language server's edit (rename, code action) applied like typing. Like :Replace, buffers that were clean
  // are saved and dirty ones stay unsaved; files outside the folder are read-only and skipped. Files are created,
  // renamed and deleted (to the trash) in the edit's order; a rename or delete stops at a file with unsaved changes.
  // Returns the changed paths.
  async applyEdit(edit: WorkspaceEdit): Promise<string[]> {
    const done: string[] = [];
    const unsaved = (path: string) => {
      const d = this.buffers.dirty().find((b) => b.path === path || b.path.startsWith(path + "/"));
      if (d) {
        throw new Error(`"${d.path}" has unsaved changes: save first (:w)`);
      }
    };
    for (const op of fileOps(this.root, edit)) {
      if (op.kind === "create") {
        await this.files.create(op.path, false).catch(() => {}); // there already: the edits that follow fill it
        done.push(op.path);
        continue;
      }
      if (op.kind === "rename") {
        unsaved(op.from);
        await this.files.rename(op.from, op.to);
        await this.moved(op.from, op.to);
        done.push(op.to);
        continue;
      }
      if (op.kind === "delete") {
        unsaved(op.path);
        await this.files.trash(op.path);
        await this.moved(op.path, null);
        done.push(op.path);
        continue;
      }
      const { path, edits } = op;
      const before = await this.buffers.open(path);
      if (before.state.readOnly) {
        continue;
      }
      const wasDirty = isDirty(before);
      const b = await this.edit(path, toChanges(before.state.doc, edits));
      if (!wasDirty) {
        await this.buffers.save(b);
      }
      done.push(path);
    }
    return done;
  }

  // What the session keeps: the file per pane (not terminals), the tabs, and every loaded buffer's cursor.
  snapshot() {
    const panes: Record<number, string> = {};
    const terms: Record<number, string> = {};
    for (const [id, p] of this.panes) {
      const shown = p.buf?.path ?? (p.viewer ? p.title : undefined);
      // A Live Preview is kept as its source file: restoring it would run the project's Vite config unasked.
      const path = shown?.startsWith(COMPONENT) ? shown.slice(COMPONENT.length) : shown;
      if (path && id > 0 && !isVirtual(path)) {
        panes[id] = path;
      } // the debugger's output isn't a file to open again
      if (p.term && id > 0) {
        terms[id] = p.cmd ?? "";
      }
    }
    const cursors: Record<string, number> = {},
      breakpoints: Record<string, Breakpoint[]> = {};
    for (const b of this.buffers.list().filter((b) => !isVirtual(b.path))) {
      cursors[b.path] = b.state.selection.main.head;
      breakpoints[b.path] = breakpointsOf(b.state);
    }
    return {
      panes,
      terms,
      tabs: Object.fromEntries(
        [...this.tabs]
          .filter(([id]) => id > 0)
          .map(([id, l]) => [id, l.filter((t) => !isTermTab(t) && !isVirtual(t) && !t.startsWith(COMPONENT))]),
      ),
      active: this.active,
      cursors,
      breakpoints,
    };
  }

  // The marketplace tab: the pane that shows it already, so a wish to filter it lands where the focus goes.
  showMarket() {
    return this.showPage(MARKET);
  }

  showSettings() {
    return this.showPage(SETTINGS);
  }

  private showPage(page: string) {
    // a visible one first
    const at = this.findPaneWithPath(page) ?? [...this.panes.keys()].find((id) => this.tabPaths(id).includes(page));
    if (at !== undefined) {
      // or it would open in a workspace that isn't shown
      this.reveal(at);
    }
    return this.open(page, at);
  }

  // Session restore: the pane's tabs before its file opens (which adds to them).
  setTabList(id: number, list: string[]) {
    this.tabs.set(id, [...list]);
    this.renderTabs(id);
  }

  pathOf(id: number) {
    const p = this.panes.get(id);
    const raw = p?.buf?.path ?? p?.title ?? this.currentTab(id);
    if (raw && raw.startsWith(PREVIEW)) {
      return raw.slice(PREVIEW.length);
    }
    return raw;
  }

  // The active editor's file, workspace-relative; null if there is none or it lies outside the folder.
  activePath(): string | null {
    const path = this.current()?.path;
    return path && !path.startsWith("/") && !path.includes("://") ? path : null; // not outside the folder, not a head:// or idx:// view
  }

  // Every loaded buffer's breakpoints (files without any are left out): what the debugger is given.
  breakpoints(): Record<string, Breakpoint[]> {
    const out: Record<string, Breakpoint[]> = {};
    for (const b of this.buffers.list()) {
      const list = breakpointsOf(b.state);
      if (list.length) {
        out[b.path] = list;
      }
    }
    return out;
  }

  // <Space>db: a breakpoint on the active editor's cursor line, or none any more. null: no editor pane.
  toggleBreakpoint(): boolean | null {
    const v = this.activeView();
    if (!v) {
      return null;
    }
    const on = toggleBreakpoint(v);
    this.emit(); // the session notices
    return on;
  }

  // <Space>dB: sets or edits a conditional breakpoint or logpoint on the cursor line.
  setBreakpoint(extra?: { condition?: string; logMessage?: string; hitCondition?: string }): Breakpoint | null {
    const v = this.activeView();
    if (!v) {
      return null;
    }
    const bp = setBreakpointOn(v, extra);
    this.emit();
    return bp;
  }

  getBreakpoint(): Breakpoint | null {
    const v = this.activeView();
    return v ? getBreakpointOf(v) : null;
  }

  // A click on file:line in a terminal: rel is the workspace-relative path, null when the file is outside the folder.
  onTermLink?: (rel: string | null, path: string, line: number, col?: number) => void;

  onRunInTerminal?: (args: {
    args: string[];
    cwd?: string;
    env?: Record<string, string | null>;
    title?: string;
  }) => Promise<{ processId?: number; shellProcessId?: number } | void>;

  runInTerminal(args: { args: string[]; cwd?: string; env?: Record<string, string | null>; title?: string }) {
    return this.onRunInTerminal ? this.onRunInTerminal(args) : Promise.resolve();
  }

  onDiffRev?: (hash: string, f: { path: string; oldPath?: string }) => Promise<void>;

  // A commit's file before and after, side by side.
  diffRev(hash: string, f: { path: string; oldPath?: string }): Promise<void> {
    return this.onDiffRev ? this.onDiffRev(hash, f) : Promise.resolve();
  }

  // The one pair a commit diff may couple: before and after of the same file, also after a rename.
  pairRevSides(left: string, right: string) {
    this.diffs.pairRevSides(left, right);
  }

  onDiffSplit?: (path: string) => Promise<void>;
  onDiffIndex?: (path: string) => Promise<void>;
  onMergeView?: (path: string) => Promise<void>;
  onMergeResolved?: (path: string) => Promise<void>;
  mergeView(path: string): Promise<void> {
    return this.onMergeView ? this.onMergeView(path) : Promise.resolve();
  }
  diffIndex(path: string): Promise<void> {
    return this.onDiffIndex ? this.onDiffIndex(path) : Promise.resolve();
  }

  diffSplit(path: string): Promise<void> {
    return this.onDiffSplit ? this.onDiffSplit(path) : Promise.resolve();
  }

  // Marks the line the debugger stopped on in path (and nowhere else); null clears it everywhere.
  setDebugLine(path: string | null, line = 0) {
    for (const b of this.buffers.list()) {
      const effects = [setDebugLine.of(b.path === path ? line : null)];
      const shown = [...this.panes.values()].filter((p) => p.buf === b);
      for (const p of shown) {
        p.view!.dispatch({ effects });
      }
      if (!shown.length) {
        b.state = b.state.update({ effects }).state;
      }
    }
  }

  // Shows the debugger's output (empty until the program prints) in the active pane.
  async showOutput() {
    await this.buffers.virtual(OUTPUT);
    await this.open(OUTPUT);
  }

  // Adds program output to the debugger's output buffer (debug://output), which is created with the first text.
  async appendOutput(text: string) {
    const b = await this.buffers.virtual(OUTPUT);
    const changes = { from: b.state.doc.length, insert: text };
    const shown = [...this.panes.values()].filter((p) => p.buf === b);
    for (const p of shown) {
      p.view!.dispatch({ changes });
    }
    if (!shown.length) {
      b.state = b.state.update({ changes }).state;
    }
    b.saved = b.state.doc; // never dirty: no file, no swap, no "unsaved" when closing
  }

  // The view of the active pane, if it is an editor.
  activeView() {
    return this.panes.get(this.active)?.view ?? null;
  }

  // Shows path in an editor pane and returns its view (for LSP jumps across files).
  async display(path: string) {
    const opened = await this.open(path);
    return opened === null ? null : (this.panes.get(opened)?.view ?? null);
  }

  // Runs the language server's or configured external formatter on the active (or given) pane/buffer.
  format(force = false, paneId = this.active, targetBuf = this.panes.get(paneId)?.buf ?? null): Promise<FormatResult> {
    const p = this.panes.get(paneId);
    const v = p?.view;
    if (!v || (targetBuf && p.buf !== targetBuf)) {
      return Promise.resolve("none");
    }
    const b = targetBuf ?? p.buf;
    const path = b && !isVirtual(b.path) ? b.path : undefined;
    const isCurrent = () => {
      const pane = this.panes.get(paneId);
      return pane?.view === v && pane?.buf === b;
    };
    const runExternal = this.files.format
      ? (filePath: string, content: string) => this.files.format!(filePath, content)
      : undefined;
    return formatDocument(v, { path, force, runExternal, isCurrent });
  }

  // Trims line ends and the file's end before :w, as one undoable change. Not for read-only (library) files.
  cleanup(paneId = this.active, targetBuf = this.panes.get(paneId)?.buf ?? null) {
    const p = this.panes.get(paneId);
    const v = p?.view,
      b = p?.buf;
    if (!v || !b || v.state.readOnly || (targetBuf && b !== targetBuf)) {
      return;
    }
    const changes = cleanupChanges(v.state.doc, b.path.endsWith(".md"));
    if (changes.length) {
      v.dispatch({ changes, userEvent: "cleanup" });
    }
  }

  wrapped() {
    const v = this.panes.get(this.active)?.view;
    return !!v && isWrapped(v.state);
  }

  // Line wrap on or off in every pane and loaded buffer (and for files opened later).
  setWrap(on: boolean) {
    this.reconfigureAll(setWrap(on));
  }

  // Shown buffers get the effect through their view only, so buffer and view states don't fork.
  private reconfigureAll(effects: StateEffect<unknown>) {
    const shown = new Set<Buffer>();
    for (const p of this.panes.values()) {
      if (!p.view) {
        continue;
      }
      p.view.dispatch({ effects });
      if (p.buf) {
        shown.add(p.buf);
      }
    }
    for (const b of this.buffers.list()) {
      if (!shown.has(b)) {
        b.state = b.state.update({ effects }).state;
      }
    }
  }

  // :set nu / rnu for every pane and loaded buffer.
  setNumbers(which: "number" | "relative", on: boolean) {
    this.reconfigureAll(setNumbers(which, on));
  }

  // settings.json was saved: indent and wrap for every loaded buffer, font for every terminal (hidden ones too).
  settingsChanged() {
    const shown = new Set<Buffer>();
    for (const p of this.panes.values()) {
      p.term?.setFont();
      if (!p.view || !p.buf) {
        continue;
      }
      p.view.dispatch({ effects: settingsEffects(p.buf.path, p.view.state.doc) });
      shown.add(p.buf);
    }
    for (const b of this.buffers.list()) {
      if (!shown.has(b)) {
        b.state = b.state.update({ effects: settingsEffects(b.path, b.state.doc) }).state;
      }
    }
    this.hidden.setFont();
    this.syncBlame();
  }

  // A language pack was installed, updated or removed: restart its server and rebuild what it switches on.
  languagesChanged(changed: LanguagePack[]) {
    for (const server of new Set(changed.map((p) => p.server).filter(Boolean))) {
      closeServer(this.wsId, server);
    }
    const exts = new Set(changed.flatMap((p) => p.extensions ?? []));
    // the old server's underlines go first, then the extensions are built anew
    const reload = (state: EditorState) => [setDiagnostics(state, []), { effects: reloadLanguageTools.of(exts) }];
    const shown = new Set<Buffer>();
    for (const p of this.panes.values()) {
      if (p.view && p.buf && exts.has(extOf(p.buf.path))) {
        for (const spec of reload(p.view.state)) {
          p.view.dispatch(spec);
        }
        shown.add(p.buf);
      }
    }
    for (const b of this.buffers.list()) {
      if (!exts.has(extOf(b.path))) {
        continue;
      }
      if (!shown.has(b)) {
        for (const spec of reload(b.state)) {
          b.state = b.state.update(spec).state;
        }
      }
      this.shownResults.delete(b.path);
      this.pushResults(b.path);
    }
  }

  // Re-reads the active buffer from disk (`:e!`).
  async reload() {
    const b = this.current();
    if (!b || isVirtual(b.path)) {
      return;
    } // no file to read again
    this.show(this.active, await this.buffers.load(b.path));
    void this.loadHead(b.path);
  }

  // Gives the file's buffer the test results the runner last reported, unless it has them already.
  private pushResults(path: string) {
    const b = this.buffers.get(path);
    const fr = testResults.get(path);
    if (!b || this.shownResults.get(path) === fr) {
      return;
    }
    this.shownResults.set(path, fr);
    const results = new Map([...(fr?.byName ?? [])].map(([name, r]) => [name, r.status] as const));
    const effects = setTestResults.of(results);
    const shown = [...this.panes.values()].filter((p) => p.buf === b);
    for (const p of shown) {
      p.view!.dispatch({ effects });
    }
    if (!shown.length) {
      b.state = b.state.update({ effects }).state;
    }
  }

  // <Space>gd in the active editor; false when there is nothing to compare with.
  toggleDiff(): Promise<boolean> {
    return this.diffs.toggle();
  }

  // <Space>fh: the active editor against an older text of its file; false without an editor.
  diffWith(original: Text) {
    return this.diffs.diffWith(original);
  }

  // What the agent wrote and nobody has accepted or rejected yet: the file's text from before, as the agent left it,
  // and the texts the user typed in between (a redo of one must not pass for the agent's own text).
  private agentFiles = new Map<string, { before: Text; after: Text; userDocs: Text[]; pendingCreate: boolean }>();

  // The text of a loaded buffer, unsaved edits included; null when the file isn't open.
  bufferText(path: string) {
    return this.buffers.get(path)?.state.doc.toString() ?? null;
  }

  // The agent writes a file: the text goes into its buffer as one edit (undo brings it back), shown as a diff with a
  // button per block. No file is written; :w saves what is left. A missing file is an empty buffer until then.
  async agentWrite(path: string, text: string) {
    const slash = path.lastIndexOf("/");
    if (slash > 0 && !this.buffers.get(path)) {
      // a new file needs its folder, or neither :w nor the crash backup can write it
      await this.files.readText(path).catch(() => this.files.create(path.slice(0, slash), true).catch(() => {}));
    }
    const id = await this.open(path, undefined, false, false);
    const view = id === null ? undefined : this.panes.get(id)?.view;
    if (!view) {
      throw new Error(`${path} could not be opened`);
    }
    const buf = this.buffers.get(path);
    const have = this.agentFiles.get(path);
    // edited since the agent's last write: only what comes now can be undone, the edits stay
    const reuse = have && view.state.doc.eq(have.after) ? have : undefined;
    const before = reuse ? reuse.before : view.state.doc;
    // a reused baseline keeps the creation state from before the first write; a new baseline takes the current one,
    // so a file created or saved in between is not called pending again
    const pendingCreate = reuse ? reuse.pendingCreate : !!buf?.pendingCreate;
    if (buf && !buf.mtime) {
      // the file is not on disk yet: an empty write waits for a save too, or :wa would skip it
      buf.pendingCreate = true;
    }
    if (have && !reuse) {
      closeDiff(view);
    }
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "agent.write" });
    this.agentFiles.set(path, { before, after: view.state.doc, userDocs: [], pendingCreate });
    agentDiff(view, before);
    this.diffs.uncover(view);
  }

  // A block's own buttons are decisions about the agent's text, not edits of the user: undo for the whole file still
  // works after them, and a kept block stays kept.
  private agentBlocks(path: string, trs: readonly Transaction[]) {
    for (const tr of trs) {
      const file = this.agentFiles.get(path);
      // a synced copy is another pane's transaction, which was counted there already
      if (!file || tr.annotation(synced)) {
        continue;
      }
      // keeping a block leaves the buffer as it is, so it counts beside the user's own edits too
      if (tr.isUserEvent("accept")) {
        file.before = getOriginalDoc(tr.state);
        continue;
      }
      const decision = tr.isUserEvent("revert") || tr.isUserEvent("undo") || tr.isUserEvent("redo");
      if (!decision) {
        // the user's own edit: a redo that brings it back must not count as the agent's text
        if (tr.docChanged && !tr.isUserEvent("agent.write")) {
          // a Text snapshot shares its structure with the live document: one string per edit would keep every copy alive
          file.userDocs.push(tr.state.doc);
        }
        continue;
      }
      // only a block decision that started at the text the agent left, and its undo or redo
      if (!tr.startState.doc.eq(file.after) || !isDiffing(tr.state) || file.userDocs.some((d) => d.eq(tr.state.doc))) {
        continue;
      }
      file.after = tr.state.doc;
    }
  }

  private viewsOf(b: Buffer) {
    return [...this.panes.values()].filter((p) => p.buf === b && p.view).map((p) => p.view!);
  }

  private endAgentDiff(b: Buffer) {
    const views = this.viewsOf(b);
    if (views.length === 0) {
      b.state = b.state.update({ effects: noDiff() }).state;
    }
    for (const v of views) {
      closeDiff(v);
    }
  }

  // The files the agent changed that still wait for a decision.
  get agentPending() {
    return [...this.agentFiles.keys()];
  }

  // Keeps what the agent wrote (the buffer stays changed and unsaved).
  agentAccept() {
    for (const path of this.agentFiles.keys()) {
      const b = this.buffers.get(path);
      if (b) {
        this.endAgentDiff(b);
      }
    }
    this.agentFiles.clear();
  }

  // Puts the files the agent wrote back to their text from before. One that changed since stays as it is, with its
  // diff and buttons, and is returned: putting it back would throw those edits away.
  agentReject() {
    const left: string[] = [];
    for (const [path, { before, after, pendingCreate }] of this.agentFiles) {
      const b = this.buffers.get(path);
      if (!b) {
        // saved, closed and evicted: there is no text left to restore or compare
        this.agentFiles.delete(path);
        continue;
      }
      const view = this.viewsOf(b)[0];
      const doc = view ? view.state.doc : b.state.doc;
      if (!doc.eq(after)) {
        left.push(path);
        continue;
      }
      this.endAgentDiff(b);
      const spec = { changes: { from: 0, to: doc.length, insert: before }, userEvent: "agent.reject" };
      if (view) {
        view.dispatch(spec);
      } else {
        b.state = b.state.update(spec).state;
      }
      // restore the creation state from before the write: an earlier accepted creation keeps waiting for a save
      b.pendingCreate = pendingCreate;
      this.agentFiles.delete(path);
    }
    this.emit();
    return left;
  }

  // HEAD moved (a commit, checkout): every loaded buffer compares against the new HEAD.
  gitChanged() {
    const mergeFiles = new Set<string>();
    for (const b of this.buffers.list()) {
      const side = diffSide(b.path);
      if (side?.stage === 2 || side?.stage === 3) {
        mergeFiles.add(side.real);
      }
      void (side ? this.refreshSide(b) : this.loadHead(b.path));
    }
    for (const real of mergeFiles) {
      void this.checkMergeResolved(real);
    }
  }

  // Once git add clears both conflict stages (2 and 3), close the empty merge sides automatically.
  private async checkMergeResolved(real: string) {
    if (!this.onMergeResolved) {
      return;
    }
    const tracked = await Promise.all(
      [2, 3].map((n) =>
        this.buffers.sideSnapshot(`stage://${n}/${real}`).then(
          (s) => s.tracked,
          () => true,
        ),
      ),
    );
    if (!tracked.some(Boolean)) {
      await this.onMergeResolved(real);
    }
  }

  // A diff side is a snapshot; after a stage or a commit it is read again, in place.
  private async refreshSide(b: Buffer) {
    const seq = (this.refreshSeq.get(b) ?? 0) + 1;
    this.refreshSeq.set(b, seq);
    const text = await this.buffers.sideText(b.path).catch(() => null);
    if (text === null || seq !== this.refreshSeq.get(b) || text === b.state.doc.toString()) {
      return;
    }
    // diff keeps cursor and selection of the read-only pane
    const changes = diff(b.state.doc.toString(), text);
    // one dispatch is enough: dispatch() hands the change to the other panes on this buffer
    const view = [...this.panes.values()].find((p) => p.buf === b)?.view;
    if (view) {
      view.dispatch({ changes, annotations: Transaction.addToHistory.of(false) });
    } else {
      b.state = b.state.update({ changes }).state;
    }
    b.saved = b.state.doc;
  }

  // Brings loaded buffers in line with disk after a watcher event (null = check all). Clean buffers reload in place,
  // keeping cursor and undo; returns a notice for dirty or deleted ones.
  async diskChanged(paths: string[] | null): Promise<string | null> {
    let touched = !paths || paths.includes(".editorconfig");
    if (touched) {
      this.editorConfig = this.loadEditorConfig();
      await this.editorConfig;
      this.settingsChanged();
    }
    const hit = (p: string) => !paths || paths.some((c) => p === c || p.startsWith(c + "/")); // a folder covers its files
    let note: string | null = null;
    for (const b of this.buffers.list().filter((b) => hit(b.path))) {
      touched = true;
      const r = await this.buffers.checkDisk(b).catch(() => ({ kind: "same" as const })); // unreadable now: leave it
      if (r.kind === "conflict") {
        note ??= `"${b.path}" changed on disk. :w! overwrites, :e! reloads`;
      } else if (r.kind === "deleted") {
        note ??= `"${b.path}" was deleted on disk`;
      } else if (r.kind === "reload") {
        const change = diff(b.state.doc.toString(), r.content);
        const pane = [...this.panes.values()].find((p) => p.buf === b);
        if (pane?.view) {
          pane.view.dispatch({ changes: change });
        } // dispatch() copies it to other panes and into b.state
        else {
          b.state = b.state.update({ changes: change }).state;
        }
        b.saved = b.state.doc;
        b.mtime = r.mtime;
      }
    }
    // A browser tab is a page, not a workspace file: neither a watcher batch nor a rescan may reload it.
    const viewerPath = (title?: string) =>
      title?.startsWith(PREVIEW)
        ? title.slice(PREVIEW.length)
        : title?.startsWith(BROWSER) || isPage(title ?? "")
          ? null
          : (title ?? "");
    for (const p of this.panes.values()) {
      const file = p.viewer ? viewerPath(p.title) : null;
      if (file !== null && hit(file)) {
        touched = true;
        p.viewer!.reload?.();
      }
    }
    if (touched) {
      this.emit(); // a build writing elsewhere changes nothing on screen: no status update, no re-render
    }
    return note;
  }

  // A file or folder was renamed to `to`, or trashed (to null). Panes showing it follow, or turn empty;
  // tabs and recent files are rewritten. The caller makes sure no affected buffer is dirty.
  async moved(from: string, to: string | null) {
    const move = (p: string) => (p === from || p.startsWith(from + "/") ? (to === null ? null : to + p.slice(from.length)) : p);
    const map = (p: string) => {
      // a preview tab follows its file
      if (!p.startsWith(PREVIEW)) {
        return move(p);
      }
      const m = move(p.slice(PREVIEW.length));
      return m === null ? null : PREVIEW + m;
    };
    for (const [id, list] of this.tabs) {
      this.tabs.set(
        id,
        list.map(map).filter((p): p is string => p !== null),
      );
    }
    const alternates = [...this.alternates];
    this.mru = this.mru.map(map).filter((p): p is string => p !== null);
    try {
      localStorage.setItem(
        this.recentKey,
        JSON.stringify(
          this.recent()
            .map(map)
            .filter((p) => p !== null),
        ),
      );
    } catch {
      /* recent files are a convenience */
    }
    // The session's per-path state follows the new name first, so the live pane state below wins over a stale entry.
    for (const [p, at] of Object.entries(this.cursors)) {
      const np = map(p);
      delete this.cursors[p];
      if (np) {
        this.cursors[np] = at;
      }
    }
    for (const [p, list] of Object.entries(this.bps)) {
      const np = map(p);
      delete this.bps[p];
      if (np) {
        this.bps[np] = list;
      }
    }
    for (const [p, t] of [...this.lastEdits]) {
      const np = map(p);
      this.lastEdits.delete(p);
      if (np) {
        this.lastEdits.set(np, t);
      }
    }
    for (const [p, state] of [...this.viewStates]) {
      const np = map(p);
      this.viewStates.delete(p);
      if (np) {
        this.viewStates.set(np, state);
      }
    }
    for (const [id, p] of this.panes) {
      const shown = p.buf?.path ?? (p.viewer ? p.title : undefined);
      if (shown === undefined || map(shown) === shown) {
        continue;
      }
      const next = map(shown);
      const v = this.panes.get(id)?.view;
      if (next && v) {
        // the pane reopens the file under its new name: keep where the cursor was and the breakpoints it had
        this.cursors[next] = v.state.selection.main.head;
        this.bps[next] = breakpointsOf(v.state);
      }
      this.navigating = true; // the same file under a new name, no jump
      try {
        if (next) {
          await this.open(next, id);
        } else {
          this.replace(id);
        }
      } finally {
        this.navigating = false;
      }
      this.renderTabs(id);
    }
    // Set last: the reopen above recorded the old name as the alternate.
    this.alternates = new Map(alternates.flatMap(([id, p]) => (map(p) === null ? [] : [[id, map(p)!]])));
    for (const b of this.buffers.list()) {
      if (map(b.path) !== b.path) {
        this.buffers.drop(b.path);
      }
    }
    for (const p of this.sourceOpened) {
      const next = map(p);
      if (next !== p) {
        this.sourceOpened.delete(p);
        if (next !== null) {
          this.sourceOpened.add(next);
        }
      }
    }
    this.emit();
  }

  show(id: number, b: Buffer, focus = true) {
    // `:e!` creates a new Buffer object; other panes still showing the old one switch too.
    for (const [oid, o] of this.panes) {
      if (oid === id || (o.buf?.path === b.path && o.buf !== b)) {
        this.setBuf(oid, b);
      }
    }
    this.touch(b.path);
    this.addTab(id, b.path);
    if (focus) {
      this.focus(id);
    }
  }

  private setBuf(id: number, b: Buffer) {
    const p = this.panes.get(id)!;
    if (p.buf && p.buf !== b) {
      this.steps.forget(id, p.buf);
    } // its view takes the other buffer's history
    p.buf = b;
    swapState(p.view!, ownDiff(b.state));
    if (isReading(b.state)) {
      toggleReading(p.view!);
    } // a preview pane's reading view stays in that pane
    p.mode = isVim() ? "normal" : "standard";
    this.watchMode(id); // setState recreates the vim plugin
    this.diffs.refreshMarks(); // a buffer that kept its marks must not show them even for a moment
  }

  // Loaded buffers, most recently shown first (followed by any loaded hidden/restored buffers not yet in MRU).
  bufferList(): Buffer[] {
    const seen = new Set<string>();
    const list: Buffer[] = [];
    for (const p of this.mru) {
      const b = this.buffers.get(p);
      if (b) {
        seen.add(b.path);
        list.push(b);
      }
    }
    for (const b of this.buffers.list()) {
      if (!seen.has(b.path)) {
        list.push(b);
      }
    }
    return list;
  }

  // Files opened in this folder, also in earlier sessions, most recent first.
  recent(): string[] {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(this.recentKey) ?? "[]");
      return Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : [];
    } catch {
      return []; // storage blocked or corrupt: no history, nothing else breaks
    }
  }

  emit(scheduleBlame = true) {
    this.checkWaits();
    // Every change of a buffer's dirty state ends in emit(), so the dots on the file names follow from here.
    const dirty = this.buffers
      .dirty()
      .map((b) => b.path)
      .join("\n");
    if (dirty !== this.dirtyTabs) {
      this.dirtyTabs = dirty;
      for (const id of this.panes.keys()) {
        this.renderTabs(id);
      }
    }
    const p = this.panes.get(this.active);
    if (!p) {
      return;
    }
    if (p.viewer) {
      return this.onStatus({
        pane: this.active,
        path: p.title!,
        dirty: false,
        mode: p.mode,
        line: 1,
        col: 1,
        lines: 1,
        info: p.viewer.status(),
      });
    }
    if (p.term) {
      const title = p.title || "shell";
      return this.onStatus({ pane: this.active, path: `${TERM}${title}`, dirty: false, mode: p.mode, line: 1, col: 1, lines: 1 });
    }
    if (!p.view) {
      return this.onStatus({
        pane: this.active,
        path: p.title ? p.title : null,
        dirty: false,
        mode: p.mode,
        line: 1,
        col: 1,
        lines: 1,
      });
    }
    const st = p.view.state,
      head = st.selection.main.head,
      l = st.doc.lineAt(head),
      unit = st.facet(indentUnit);
    const scopes = statusScopes(st, head);
    this.onStatus({
      pane: this.active,
      path: p.buf?.path ?? null,
      dirty: p.buf ? isDirty(p.buf) : false,
      mode: isReading(st) ? "read" : isVim() ? vimMode(p.view, p.mode) : "standard",
      line: l.number,
      col: head - l.from + 1,
      lines: st.doc.lines,
      eol: p.buf ? (p.buf.eol === "\r\n" ? "CRLF" : "LF") : undefined,
      plain: p.buf?.plain || undefined,
      indent: unit.includes("\t") ? "Tabs" : `Spaces ${unit.length}`,
      words: (p.buf && isProse(p.buf.path) ? this.words.count(p.buf.path, st.doc) : null) ?? undefined,
      prose: proseCount(st) ?? undefined,
      selected: selectionSize(st.doc, st.selection.main.from, st.selection.main.to) || undefined,
      blame:
        this.blame?.view === p.view && this.blame.path === p.buf?.path && this.blame.line === l.number
          ? this.blame.text
          : undefined,
      search: this.searchCount(p.view, head, p.buf?.path ?? ""),
      recording: (this.recording = recordingRegister()),
      scopes: scopes.length ? scopes : undefined,
    });
    if (scheduleBlame) {
      this.scheduleBlame();
    }
  }

  // The "3/12" for Vim's last search; undefined before the first one. :noh clears the highlight but not the query, so
  // the count stays (the overlay is set a moment after the search and no cursor move follows, so it can't be the signal).
  private searchCount(view: EditorView, head: number, owner: string): string | undefined {
    const query = lastSearchQuery(view);
    return (query?.source && this.searches.count(owner, view.state.doc, query, head)) || undefined;
  }

  // Sends text to the active or panel terminal; returns false if no terminal is running.
  sendToTerm(text: string): boolean {
    const p = this.panes.get(PANEL);
    if (p?.term) {
      p.term.input(text.endsWith("\n") ? text : text + "\n");
      return true;
    }
    for (const [id, pane] of this.panes) {
      // never a shell nobody sees
      if (pane.term && !this.away.has(id)) {
        pane.term.input(text.endsWith("\n") ? text : text + "\n");
        return true;
      }
    }
    return false;
  }

  // Terminal zoom: d px more for every terminal (shown or hidden), 0 back to the size from settings.json.
  zoomTerms(d: number): number {
    setTermZoom(d ? termZoom() + d : 0);
    for (const p of this.panes.values()) {
      p.term?.setFont();
    }
    this.hidden.setFont();
    return termFontSize();
  }

  // Hidden terminals by name, for the buffer list.
  hiddenTerms() {
    return this.hidden.titles().map((t) => `term://${t}`);
  }

  // Moves an existing running terminal from fromId to toId without restarting its shell process.
  moveTerminal(fromId: number, toId: number, title?: string): boolean {
    if (this.hasUnnamedText(toId)) {
      return false; // before the shell leaves its old pane
    }
    const to = this.panes.get(toId);
    if (!to) {
      return false;
    }

    const from = this.panes.get(fromId);
    let h: { term: TermHandle; box: HTMLElement; title: string; cmd: string } | null = null;

    if (from?.term && (!title || from.title === title)) {
      const box = from.el.querySelector<HTMLElement>(":scope > .pane-term");
      if (box) {
        box.remove();
        h = { term: from.term, box, title: from.title ?? "shell", cmd: from.cmd ?? "" };
        from.term = undefined;
        from.title = undefined;
        if (fromId > 0) {
          this.dropTermTab(h.title);
          const remaining = this.tabs.get(fromId) ?? [];
          const next = remaining[remaining.length - 1];
          if (next) {
            void this.open(next, fromId, false, false);
          } else {
            this.replace(fromId);
          }
        } else if (fromId === PANEL) {
          this.dropTermTab(h.title);
          const next = this.tabPaths(PANEL).pop();
          if (next) {
            this.unhide(next.slice(TERM.length), PANEL, false);
          } else {
            this.panes.delete(PANEL);
            this.tabs.delete(PANEL);
          }
        }
      }
    } else if (title && this.hidden.has(title)) {
      h = this.hidden.take(title) ?? null;
      if (h) {
        this.dropTermTab(h.title);
      }
    }

    if (!h) {
      return false;
    }

    // Remove tab from any previous pane to prevent duplicate tabs
    this.dropTermTab(h.title);

    const toIsTerm = !!to.term;
    this.detach(toId, false, toIsTerm);
    this.showTerm(toId, to.el, h);
    if (this.active === fromId) {
      this.setActive(toId);
    }
    return true;
  }

  // :q! on a terminal: the shell ends instead of hiding.
  killTerm(id: number) {
    const p = this.panes.get(id);
    p?.term?.dispose();
    if (p) {
      p.term = undefined;
    }
  }

  // The folder closes: hidden shells go with it.
  dropHidden() {
    this.hidden.disposeAll();
  }

  // The folder closes: a pending word count would otherwise report into a gone window.
  dispose() {
    this.words.clear();
    this.searches.clear();
  }

  private showTerm(
    id: number,
    el: HTMLElement,
    h: { term: TermHandle; box: HTMLElement; title: string; cmd: string },
    focus = true,
  ) {
    el.append(h.box);
    // back from hidden: it is in the layout again
    h.term.gpu(true);
    const mode = h.box.dataset.mode ?? "terminal";
    this.panes.set(id, { el, term: h.term, buf: null, mode, title: h.title, cmd: h.cmd });
    this.addTab(id, `${TERM}${h.title}`);
    el.addEventListener("focusin", () => this.panes.get(id)?.term === h.term && this.setActive(id));
    if (focus) {
      this.focus(id);
    }
  }

  private hide(p: Pane) {
    const box = p.el.querySelector<HTMLElement>(":scope > .pane-term")!;
    this.hidden.add({ term: p.term!, box, title: p.title!, cmd: p.cmd ?? "" });
  }

  // Shows hidden terminal `title` in pane id, in place of what it showed (a terminal there is hidden in turn).
  private unhide(title: string, id: number, focus = true): number {
    const p = this.panes.get(id);
    if (p?.term && p.title === title) {
      if (focus) {
        this.focus(id);
      }
      return id;
    } // its own tab
    if (!this.hidden.has(title)) {
      throw new Error(`No terminal "${title}"`);
    }
    if (!p) {
      throw new Error("No pane to show it in");
    }
    const h = this.hidden.take(title)!;
    // a shell moving between the panel and a split takes its tab with it
    for (const [other, list] of this.tabs) {
      const i = list.indexOf(`${TERM}${title}`);
      if (i >= 0 && other !== id && (other === PANEL || id === PANEL)) {
        list.splice(i, 1);
        this.renderTabs(other);
      }
    }
    this.detach(id, false, !!p.term);
    this.showTerm(id, p.el, h, focus);
    return id;
  }

  private termMode(t: TermHandle | undefined, m: string) {
    if (!t) {
      return;
    } // the first mode, from inside openTerminal: showTerm reads it from the box
    const id = [...this.panes].find(([, p]) => p.term === t)?.[0];
    const p = id === undefined ? undefined : this.panes.get(id);
    if (!p) {
      return;
    }
    p.mode = m;
    if (id === this.active) {
      this.emit();
    }
  }

  // A shell ended: a hidden one leaves the list; a shown one closes its tab, or its pane when it was alone.
  // A caller's own onExit replaces that (a task keeps its output).
  private termExited(t: TermHandle, onExit?: () => void) {
    const gone = this.hidden.end(t);
    if (gone) {
      return this.dropTermTab(gone);
    }
    if (onExit) {
      return onExit();
    }
    const id = [...this.panes].find(([, p]) => p.term === t)?.[0];
    if (id === undefined) {
      return;
    }
    // With other tabs in its pane, only its tab closes; alone, the pane does.
    if (id === PANEL || (this.tabs.get(id) ?? []).length > 1) {
      void this.tabClose(this.currentTab(id), id);
    } else {
      this.onTermExit(id);
    }
  }

  // A hidden shell ended: its tab goes from every pane.
  private dropTermTab(title: string) {
    for (const [id, list] of this.tabs) {
      const i = list.indexOf(`${TERM}${title}`);
      if (i >= 0) {
        list.splice(i, 1);
        this.renderTabs(id);
      }
    }
  }

  private setActive(id: number) {
    if (!this.panes.has(id)) {
      return;
    }
    this.active = id;
    if ((this.panes.get(id)!.view || this.panes.get(id)!.viewer) && !this.isLive(id)) {
      this.lastEditor = id;
    }
    this.renderStrip();
    const b = this.panes.get(id)!.buf;
    if (b) {
      this.touch(b.path);
    }
    this.emit();
  }

  private touch(path: string) {
    this.mru = [path, ...this.mru.filter((p) => p !== path)];
    if (isVirtual(path)) {
      return;
    } // nothing to open again from Recent files after a restart
    try {
      const r = [path, ...this.recent().filter((p) => p !== path)].slice(0, RECENT_MAX);
      localStorage.setItem(this.recentKey, JSON.stringify(r));
    } catch {
      // storage blocked: recent files are a convenience
    }
  }

  private watchMode(id: number) {
    const p = this.panes.get(id);
    if (!p?.view) {
      return;
    }
    watchVim(p.view, {
      mode: (mode) => {
        p.mode = isVim() ? mode : "standard";
        if (id === this.active) {
          this.emit();
        }
      },
      // qq and q change no text and no mode, so the status line hears about a macro starting or ending here.
      done: () => {
        if (id === this.active) {
          if (recordingRegister() !== this.recording) {
            this.emit();
          }
          this.emit();
        }
      },
    });
  }

  // u or <C-r> in pane id: false lets Vim undo in this pane, as it would anyway.
  private historyIn(id: number, redoing: boolean): boolean {
    const b = this.panes.get(id)?.buf;
    const owner = b ? this.steps.owner(b, redoing) : undefined;
    const o = owner === undefined || owner === id ? undefined : this.panes.get(owner);
    if (!o?.view || o.buf !== b) {
      return false;
    }
    (redoing ? redo : undo)(o.view);
    this.panes.get(id)!.view!.dispatch({ selection: { anchor: o.view.state.selection.main.head } });
    return true;
  }

  private dispatch(id: number, trs: readonly Transaction[], v: EditorView) {
    const depth = undoDepth(v.state);
    v.update(trs);
    const p = this.panes.get(id);
    if (p?.buf && trs.some((t) => t.docChanged && !t.annotation(synced))) {
      this.steps.track(id, p.buf, trs, depth, v.state);
    }
    if (p?.buf) {
      // Other panes on the same buffer get the same changes, outside their undo history (see steps).
      for (const tr of trs) {
        if (!tr.docChanged || tr.annotation(synced)) {
          continue;
        }
        for (const [oid, o] of this.panes) {
          if (oid !== id && o.buf === p.buf) {
            o.view!.dispatch({ changes: tr.changes, annotations: [synced.of(true), Transaction.addToHistory.of(false)] });
          }
        }
      }
      // the docs are equal now; keep the state of the pane that was typed in
      p.buf.state = v.state;
      this.agentBlocks(p.buf.path, trs);
      if (trs.some((t) => t.docChanged)) {
        this.diffs.scheduleMarks();
        this.lastEdits.set(p.buf.path, Date.now());
        if (this.blame?.view === v) {
          this.blame = undefined;
        }
        for (const [oid, o] of this.panes) {
          if (oid !== id && o.viewer?.reload && this.pathOf(oid) === p.buf.path) {
            o.viewer.reload();
          }
        }
      }
      if (trs.some((t) => t.effects.some((e) => e.is(setBreakpointLines)))) {
        this.onBreakpointsChanged?.(p.buf.path, this.breakpoints()[p.buf.path] ?? []);
      }
    }
    if (id === this.active) {
      this.emit();
    }
  }
}

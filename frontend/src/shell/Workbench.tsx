import { mdLinks } from "../editor/mdrender";
import { setDropHandler } from "./dnd";
import { StartHub } from "./StartHub";
import { lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, FilePlus, FolderOpen, FolderPlus, GitBranch, GitCommitHorizontal, ListChevronsDownUp } from "lucide-react";
import { flushSync } from "react-dom";
import { EditorView } from "@codemirror/view";
import { backend, type FileStatus, type Info, type OpenEvent } from "../core/backend";
import { Commands } from "../core/commands";
import {
  defaultKeymap,
  isMac,
  keyName,
  keysFor,
  mergeKeymap,
  parseUserKeymap,
  Sequencer,
  withLeader,
  type Binding,
} from "../core/keymap";
import { diff, lf, diffSide, parseRev, revSides } from "../core/buffers";
import { AgentPanel } from "./AgentPanel";
import { PREVIEW, previewPath } from "../core/viewers";
import { expandTask, parseWatcherProblems, runInTerminalOptions } from "../core/tasks";
import { docBuild, type DocBuild } from "../core/docBuild";
import { Quickfix } from "../core/quickfix";
import { setLspMessages, installHint } from "../editor/lsp";
import { firstMissing } from "./lspMissing";
import { proseLanguage } from "../editor/prose";
import { diagnosticsFor } from "../editor/diagnostics";
import { projectTasks, type ProjectTask } from "../core/projectTasks";
import { installMarkJump, installPaletteKey, installVim, isEx } from "../editor/vim/setup";
import { openTerminal, type TermHandle, type TermOptions } from "../terminal/terminal";
import { StatuslineGit } from "./StatuslineGit";
import { Editors, PANEL, revPanePlan, type Status } from "./editors";
import {
  borders,
  close,
  equalize,
  neighbor,
  panes,
  rects,
  resize,
  setBorder,
  split,
  topStrips,
  type Dir,
  type Layout,
} from "./layout";
import { DEFAULTS, isVim, loadSettings, parseSettings, proseOn, settings, settingsError } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";
import { loadSnippets, snippetsError } from "../core/snippets";
import { Picker, type Item, type PickerSource } from "./Picker";
import { fileIcon } from "../theme/icons";
import { Tree, type TreeHandle } from "./Tree";
import { GitChanges } from "./GitChanges";
import { gitMarks, single } from "./gitstatus";
import { copyDone, copyLabel, copyProgress, type DropCopies } from "./dropCopies";
import { loadSession, mergeBreakpoints, mergeCursors, saveSession, type Session } from "./session";
import { extOf, serverFor } from "../lang/registry";
import { commandIcon, folderIcon } from "../theme/icons";
import { bang, errText, inTree, LIMIT, type Ctx } from "./commands/context";
import { fileCommands } from "./commands/file";
import { findCommands } from "./commands/find";
import { pickFilePane, toggleMergeView } from "./mergeView";
import { debugCommands } from "./commands/debug";
import { dapStream } from "../debug/transport";
import { AgentSession, type AgentStatus } from "./agent";
import { agentStream } from "../agent/transport";
import { agentCommands, agentName } from "./commands/agent";
import { Debugger, type DebugStatus } from "./debugger";
import { gitCommands, commitAction } from "./commands/git";
import { lspCommands } from "./commands/lsp";
import { quickfixTools } from "./commands/quickfix";
import { restoreTabs, viewCommands } from "./commands/view";
import { harpoonCommands } from "./commands/harpoon";
import { testCommands } from "./commands/tests";
import { forgetFolder, recentFolders, switchableFolders, typedFolder } from "./folders";

// Rows of the folder switcher: more are reached by typing.
const FOLDER_ROWS = 8;
const OPEN_KEY = isMac ? "Cmd+O" : "Ctrl+Shift+O";
const REMOVE_KEY = isMac ? "Cmd+Backspace" : "Ctrl+Delete";
const HOME_RE = /^\/(?:Users|home)\/[^/]+/;
import { updaterStore, type UpdateProgress, type UpdateState } from "../core/updater";
import { applyDiagText } from "./diagText";
import { mainKey, paletteKey, prettyKeys, splitTitle } from "./commandText";
import { publishCommands, recentCommands, rememberCommand } from "./recentCommands";
import { forget, remember } from "./resume";
import { startDrag } from "./dnd";
import { notify } from "../core/notifications";
import { Notifications } from "./Notifications";
import { Deferred } from "./Deferred";
import { exItems, rememberEx } from "./exList";
import { PeekPreview } from "./PeekPreview";

// Opened rarely: their own chunks, so the docs text and the dialogs don't weigh on the start.
const UpdateDialog = lazy(() => import("./UpdateDialog").then((m) => ({ default: m.UpdateDialog })));
const WhatsNewDialog = lazy(() => import("./WhatsNewDialog").then((m) => ({ default: m.WhatsNewDialog })));
const DocsHub = lazy(() => import("./DocsHub").then((m) => ({ default: m.DocsHub })));
import { Handle, Hints, Pane } from "./parts";
import { SIDEBAR_CLOSE, SIDEBAR_W, clampSidebar, useSidebarWidth } from "./sidebarWidth";
import { ContextMenu, IconButton, Seg, type MenuItem } from "../ui/ui";
import "./shell.css";

const STEP = 0.05; // <C-w>+/-/</>: share of the parent split (or of the window for the panel)

const clampPanel = (h: number) => Math.min(0.9, Math.max(0.1, h));
type Dock = "bottom" | "right" | "top";
const DOCKS: Dock[] = ["bottom", "right", "top"]; // term.dock cycles them

const GIT_GAP = 300; // ms between two `git status` runs while files keep changing

// One workspace: tree on the left, editor panes in splits, status line. Every action is a command (ADR-0010).
// onSwitch opens another folder in this window: a root from the recent list, or null for the folder dialog.
// initial: a file to open in pane 1 after the session is back (settings.json in the settings window).
export function previewKindForPath(fromPath: string | undefined): "svg" | "html" | "markdown" {
  if (fromPath && /\.svg$/i.test(fromPath)) {
    return "svg";
  }
  if (fromPath && /\.html?$/i.test(fromPath)) {
    return "html";
  }
  return "markdown";
}

export async function restoreSwap(ed: Editors, path: string, text: string) {
  await ed.open(path);
  const buf = ed.buffers.get(path) ?? (await ed.buffers.open(path));
  const b = await ed.edit(path, [diff(buf.state.doc.toString(), text)]);
  if (!b.mtime) {
    // the file is not on disk: the swap is the only sign that it was created, even when it is empty
    b.pendingCreate = true;
  }
  ed.buffers.adoptSwap(b);
}

// A native button turns Space into a click itself; the key sequencer must not swallow it.
export const nativeActivation = (target: Element | null, key: string) => key === "<Space>" && !!target?.closest?.("button");

// The palette's list on a fresh install, before any command has been used.
const STARTER = [
  "find.files",
  "find.grep",
  "git.status",
  "term.split",
  "theme.switch",
  "keymap.show",
  "settings.open",
  "view.zen",
];

export function Workbench({ ws, onSwitch, initial }: { ws: Info; onSwitch(root: string | null): void; initial?: string }) {
  const files = useMemo(() => backend.files(ws.id), [ws.id]);
  const [status, setStatus] = useState<Status>({ pane: 1, path: null, dirty: false, mode: "normal", line: 1, col: 1, lines: 1 });
  const lastSplit = useRef(1); // the split pane to go back to from the panel
  const [session] = useState<Session | null>(() => loadSession(ws.root)); // how this folder looked last time
  const ed = useMemo(() => {
    const e = new Editors(files, ws.root, ws.id, (s) => {
      if (s.pane !== PANEL) {
        lastSplit.current = s.pane;
      }
      setStatus(s);
    });
    e.cursors = session?.cursors ?? {};
    e.bps = session?.breakpoints ?? {};
    return e;
  }, [files, ws.root, ws.id]);
  // The window title names the open file and the folder, like VS Code: "main.go — ayaz".
  const titleFile = status.path && !status.path.includes("://") ? status.path.slice(status.path.lastIndexOf("/") + 1) : "";
  useEffect(() => {
    void backend.setTitle(titleFile ? `${titleFile} — ${ws.name}` : ws.name).catch(() => {});
  }, [titleFile, ws.name]);
  useEffect(() => forget, [ed]); // the last picker holds this folder's files
  useEffect(() => installMarkJump((path, line, col) => void ed.openAt(path, line + 1, col)), [ed]);
  // null: no panel terminal; "hidden": it runs but isn't shown (Cmd+J toggles, like VS Code).
  const [panel, setPanel] = useState<"shown" | "hidden" | null>(null);
  const dockRef = useRef<Dock>("bottom");
  const panelRef = useRef(panel);
  panelRef.current = panel;
  // Panel height as a share of the window, kept per folder like recent files.
  const sizeKey = `ayaz.layout:${ws.root}`;
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(sizeKey) ?? "{}") ?? {};
    } catch {
      return {};
    } // storage blocked or corrupt
  })();
  const [panelH, setPanelH] = useState(() => (typeof saved.panel === "number" ? clampPanel(saved.panel) : 0.35));
  const [dock, setDock] = useState<Dock>(() => (DOCKS.includes(saved.dock) ? saved.dock : "bottom"));
  dockRef.current = dock;
  useEffect(() => {
    try {
      localStorage.setItem(sizeKey, JSON.stringify({ panel: panelH, dock }));
    } catch {
      /* a convenience */
    }
  }, [panelH, dock]);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null); // right click on a tab
  const [plus, setPlus] = useState<{ x: number; y: number; id: number } | null>(null); // the + menu under a tab bar's button
  const [max, setMax] = useState(false); // the panel fills the editor area
  const panesEl = useRef<HTMLDivElement>(null);
  const panelEl = useRef<HTMLDivElement>(null);
  const [panelTabs, setPanelTabs] = useState<{ list: string[]; cur?: string }>({ list: [] });
  const [floatTerm, setFloatTerm] = useState(false);
  const [floatMounted, setFloatMounted] = useState(false);
  const floatHandle = useRef<TermHandle | null>(null);
  useEffect(() => () => floatHandle.current?.dispose(), []);
  const toggleFloatTerm = () => {
    setFloatTerm((open) => {
      const next = !open;
      if (next) {
        setFloatMounted(true);
        requestAnimationFrame(() => {
          // after the dialog is in the layout again
          floatHandle.current?.gpu(true);
          floatHandle.current?.focus();
        });
      } else {
        floatHandle.current?.gpu(false);
        ed.focus(ed.active);
      }
      return next;
    });
  };
  const termFor = useRef(new Map<number, TermOptions>()); // new pane → the terminal it runs
  const seq = useRef<Sequencer | null>(null);
  const [hints, setHints] = useState<{ keys: string[]; next: Binding[] } | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hintsShown = useRef(false);
  // which-key: after 200 ms in a sequence, show what may follow; once shown, follow along at once.
  const showHints = (keys: string[], next: Binding[]) => {
    clearTimeout(hintTimer.current);
    const set = (h: typeof hints) => {
      hintsShown.current = !!h;
      setHints(h);
    };
    if (!keys.length) {
      return set(null);
    }
    if (hintsShown.current) {
      set({ keys, next });
    } else {
      hintTimer.current = setTimeout(() => set({ keys, next }), 200);
    }
  };
  const [layout, setLayout] = useState<Layout>(session?.layout ?? { pane: 1 });
  const [branch, setBranch] = useState("");
  const [upstream, setUpstream] = useState({ ahead: 0, behind: 0 }); // commits to push and to pull
  const [changesRequest, setChangesRequest] = useState(0); // the statusline's changed count asks the panel for its Changes page
  const [diag, setDiag] = useState({ errors: 0, warnings: 0 });
  const [changes, setChanges] = useState(0); // paths git reports as changed, untracked or conflicted
  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});
  const [gitDetailed, setGitDetailed] = useState<FileStatus[]>([]);
  // Bumped on every git:changed, so the History section reloads.
  const [gitRev, setGitRev] = useState(0);
  const [sideTab, setSideTab] = useState<"files" | "git">("files");
  const [lspMissing, setLspMissing] = useState<ReadonlySet<string>>(new Set()); // servers not found in PATH
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  // true: open at the first topic
  const [showDocs, setShowDocs] = useState<string | boolean>(false);
  // <C-g>: what there is to know about the file
  const [card, setCard] = useState(false);
  const lastActivePaneRef = useRef<number | null>(null);

  const openDocs = (docId: string | boolean) => {
    if (docId !== false) {
      lastActivePaneRef.current = ed.active;
    }
    setShowDocs(docId);
  };
  const [updateState, setUpdateState] = useState<UpdateState>(() => updaterStore.state);
  const [updateInfo, setUpdateInfo] = useState(() => updaterStore.info);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(() => updaterStore.progress);
  // Big Finder drops being copied.
  const [copying, setCopying] = useState<DropCopies>({});

  useEffect(() => {
    return updaterStore.subscribe(() => {
      setUpdateState(updaterStore.state);
      setUpdateInfo(updaterStore.info);
      setUpdateProgress(updaterStore.progress);
    });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      updaterStore.check(false).catch(() => {});
    }, 5000);
    return () => clearTimeout(t);
  }, []);
  const [picker, setPicker] = useState<PickerSource | null>(null);
  const setPickerRef = useRef(setPicker);
  const [bindings, setBindings] = useState<Binding[] | null>(null);
  const tree = useRef<TreeHandle>(null);
  const quitRef = useRef<(force: boolean) => Promise<unknown>>(() => Promise.resolve());
  const lastCloseAttempt = useRef<number>(0);
  const splitFrom = useRef(new Map<number, number>()); // new pane → the pane it was split from
  // highest pane id handed out: an id is never used twice
  const topPane = useRef(0);
  const openNext = useRef(new Map<number, string>()); // new panes → the file they show once mounted (open to the side)
  const moveTermNext = useRef(new Map<number, { fromId: number; title?: string }>());
  const previewNext = useRef(new Set<number>()); // new panes that turn into a Markdown preview once mounted
  const previews = useRef(new Set<number>()); // panes showing a preview
  const sidebarKey = "ayaz.sidebar";
  // The tree is either pinned beside the code (kept per user) or a drawer: out for one trip, gone once a pane has
  // the focus again. Without a file to show, the window starts with the drawer out.
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem(sidebarKey) !== "off";
    } catch {
      return true;
    }
  });
  const [peek, setPeek] = useState(() => !pinned && !initial && !Object.keys(session?.panes ?? {}).length);
  const sidebar = pinned || peek;
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const peekRef = useRef(peek);
  peekRef.current = peek;
  const sideTabRef = useRef(sideTab);
  sideTabRef.current = sideTab;
  // under the drawer's cursor
  const [peekFile, setPeekFile] = useState<string | null>(null);
  // what the preview actually shows
  const [peekShown, setPeekShown] = useState<string | null>(null);
  useEffect(() => {
    if (!peek) {
      setPeekFile(null);
    }
  }, [peek]);
  const [side, setSide] = useState(() => settings().sidebar);
  const [gitHistory, setGitHistory] = useState(() => settings().gitHistory);
  // graph lines beside the commits (kept per user)
  const [graphLines, setGraphLines] = useState(() => {
    try {
      return localStorage.getItem("ayaz.gitGraph") !== "off";
    } catch {
      return true;
    }
  });
  const graphLinesRef = useRef(graphLines);
  const [sidebarW, setSidebarW] = useSidebarWidth();
  const [zen, setZen] = useState(false);
  const sidebarOn = useRef(sidebar);
  sidebarOn.current = sidebar;
  const pinSidebar = (on: boolean) => {
    const changed = pinnedRef.current !== on;
    pinnedRef.current = on;
    setPinned(on);
    setPeek(false);
    try {
      localStorage.setItem(sidebarKey, on ? "on" : "off");
    } catch {
      /* a convenience */
    }
    if (changed) {
      sayRef.current(on ? "Sidebar pinned" : "Sidebar unpinned");
    }
  };
  // flushSync: the tree must be shown before it can take the focus.
  const showDrawer = () => {
    if (!sidebarOn.current) {
      flushSync(() => setPeek(true));
      sidebarOn.current = true;
    }
  };
  // The focus went into the code or a terminal: the drawer's trip is over. The Git tab stays until Esc, so a file
  // can be looked at between two stage clicks.
  const leaveDrawer = () => {
    if (peekRef.current && sideTabRef.current === "files") {
      setPeek(false);
    }
  };
  useEffect(() => restoreTabs(ed), [ed]);
  useEffect(() => ed.setStrips(topStrips(layout)), [ed, layout]);
  useEffect(applyDiagText, []);
  const lay = useRef(layout);
  lay.current = layout;

  const restoring = useRef(0); // panes still opening their session file: saving now would forget it
  const saveNow = () => {
    if (restoring.current) {
      return;
    }
    const snap = ed.snapshot();
    ed.cursors = mergeCursors(ed.cursors, snap.cursors);
    ed.bps = mergeBreakpoints(ed.bps, snap.breakpoints);
    const kept = { cursors: ed.cursors, breakpoints: ed.bps };
    saveSession(ws.root, { ...snap, ...kept, layout: lay.current, previews: [...previews.current] });
  };
  // Split, file, tab or cursor changed: save at most every 500 ms. Not a debounce: steady status updates
  // (a build writing files) would push it back forever. Leaving the folder saves at once.
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    saveTimer.current ??= setTimeout(() => {
      saveTimer.current = undefined;
      saveNow();
    }, 500);
  }, [layout, status]);
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      saveNow();
      ed.dropHidden();
    },
    [ed],
  );

  // A pane from the session gets its tabs and file back, once. A file that is gone by now is skipped.
  // Panes split off later aren't the session's: restoring them would pull the focus back to session.active.
  const unrestored = useRef(new Set(session ? panes(session.layout) : []));
  const restore = async (id: number) => {
    if (!session || !unrestored.current.delete(id)) {
      return;
    }
    if (session.tabs[id]) {
      ed.setTabList(id, session.tabs[id]);
    }
    const path = session.panes[id];
    restoring.current++;
    try {
      if (path) {
        await ed.open(path, id).catch(() => {});
        const b = ed.buffers.get(path);
        if (b && !b.mtime && !b.state.doc.length) {
          await ed.moved(path, null);
        }
        if (session.previews.includes(id)) {
          ed.focus(id);
          const clean = previewPath(path); // a saved HTML preview already carries preview://; do not add it twice
          if (clean.endsWith(".svg")) {
            ed.showViewer(id, clean);
          } else if (/\.html?$/i.test(clean)) {
            ed.showViewer(id, PREVIEW + clean);
          } else if (b && !ed.isReading(id)) {
            ed.toggleReading();
          }
          previews.current.add(id);
        }
      }
      // Every pane is mounted by now (they mount in one commit). Without files, start in the tree as usual.
      // A picker opened meanwhile (<Space>rr, a swap to restore) keeps the keys.
      if (document.activeElement?.closest(".picker")) {
        return;
      }
      if (Object.keys(session.panes).length) {
        ed.focus(session.active);
      } else {
        tree.current?.focus();
      }
    } finally {
      restoring.current--;
    }
  };

  // Another folder in this window (null: the folder dialog); unsaved text stays, so it must be saved first.
  const switchProject = (root: string | null) => {
    const d = ed.buffers.dirty();
    return d.length ? fail(`No write since last change for "${d[0].path}": save first (:w)`) : onSwitch(root);
  };
  const commands = useMemo(() => new Commands(), []);
  const qf = useMemo(() => new Quickfix(), []);
  // Messages are toasts (core/notifications); a sticky error (a broken config, unsaved text that is not backed up) stays
  // until it is fixed or closed.
  const fail = (text: string, sticky = false, key?: string) => {
    notify.fail(text, sticky ? 0 : 5500, undefined, key);
  };
  const say = (text: string) => {
    notify.say(text);
  };
  // The debugger (M48): one session per window, its stops shown in the editors, its state in the status line.
  const [debug, setDebug] = useState<DebugStatus>("idle");
  const sayRef = useRef(say);
  sayRef.current = say;
  const dbg = useMemo(
    () =>
      new Debugger(
        ws.root,
        ed,
        (adapter) => dapStream(ws.id, adapter),
        setDebug,
        (t) => sayRef.current(t),
        { list: (d) => files.list(d), read: async (p) => (await files.readText(p)).content },
      ),
    [ed],
  );
  const [agentStatus, setAgentStatus] = useState<AgentStatus>("idle");
  const [, setAgentTick] = useState(0);
  // the panel beside the panes: shown or not is kept for the next start
  const [agentOpen, setAgentOpen] = useState(() => localStorage.getItem("ayaz.agentPanel") === "1");
  const agentInput = useRef<HTMLTextAreaElement>(null);
  const agentOpenRef = useRef(agentOpen);
  agentOpenRef.current = agentOpen;
  const [agentFocus, setAgentFocus] = useState(0);
  const showAgent = (on: boolean, focus = on) => {
    setAgentOpen(on);
    localStorage.setItem("ayaz.agentPanel", on ? "1" : "0");
    if (focus) {
      setAgentFocus((n) => n + 1);
    }
    if (on) {
      void agent.prepare();
    }
  };
  useEffect(() => {
    if (agentFocus && agentOpen) {
      agentInput.current?.focus();
    }
  }, [agentFocus]);
  const agent = useMemo(
    () =>
      new AgentSession(
        ws.root,
        { changed: () => setAgentTick((n) => n + 1) },
        (command) => agentStream(ws.id, command, settings().agent.auth),
        () => settings().agent.command,
        async (p) => (await files.readText(p)).content,
        setAgentStatus,
        (t, error) => (error ? fail(t) : sayRef.current(t)),
        {
          buffer: (p) => ed.bufferText(p),
          write: (p, text) => ed.agentWrite(p, text),
          pending: () => ed.agentPending,
          accept: () => ed.agentAccept(),
          reject: () => ed.agentReject(),
          choose: (title, answers, signal) =>
            new Promise((resolve) => {
              let done = false;
              // A question that was answered or dismissed must not stay attached to the session's signal.
              let abort = () => {};
              const finish = (i?: number) => {
                if (!done) {
                  done = true;
                  signal.removeEventListener("abort", abort);
                  resolve(i);
                }
              };
              const source: PickerSource = {
                title,
                query: async (q) =>
                  answers.map((label) => ({ label })).filter((i) => i.label.toLowerCase().includes(q.toLowerCase())),
                pick: (item) => finish(answers.indexOf(item.label)),
                close: () => finish(undefined),
              };
              abort = () => {
                setPickerRef.current((p) => (p === source ? null : p));
                finish(undefined);
              };
              signal.addEventListener("abort", abort);
              setPickerRef.current(source);
            }),
        },
      ),
    [ed],
  );
  useEffect(() => {
    agent.attach();
    if (agentOpenRef.current) {
      void agent.prepare();
    }
    // the agent's command isn't in PATH: the Go side says so on the lsp channel
    const off = backend.onLspStatus(ws.id, (s) => s.lang === "agent" && s.state === "missing" && agent.missingCommand(s.command));
    return () => {
      off();
      agent.dispose();
    };
  }, [agent]);
  useEffect(() => {
    ed.onBreakpointsChanged = (path, bps) => {
      dbg.breakpointsChanged(path, bps);
    };
    ed.onTestClick = () => void run("test.nearest");
    // StrictMode runs setup, cleanup, setup on the same instance
    dbg.attach();
    return () => {
      dbg.dispose();
    };
  }, [ed, dbg]);
  useEffect(
    () =>
      setLspMessages(ws.id, (text, level) => {
        if (level === "error" || level === "warning") {
          if (level === "error") {
            notify.fail(text);
          } else {
            notify.warn(text);
          }
        }
      }),
    [ws.id],
  );
  const run = (id: string, arg?: string): Promise<void> =>
    Promise.resolve(commands.run(id, arg))
      .then(() => {})
      .catch((e) => fail(errText(e)));

  useEffect(() => {
    // Closes the window (ADR-0014: one workspace per window); the app quits after the last one.
    const quit = async (force: boolean) => {
      const d = ed.buffers.dirty();
      if (d.length && !force) {
        return notify.fail(`Unsaved changes in "${d[0].path}": click close again or :qa! to discard`, 5500, {
          label: "Discard & Close",
          run: () => void quit(true),
        });
      }
      if (force) {
        await ed.buffers.discardSwaps().catch(() => {});
      } // thrown away on purpose: nothing to restore
      saveNow();
      await backend.closeWindow();
    };
    quitRef.current = quit;

    const closePane = async (force: boolean, id = ed.active) => {
      if (id === PANEL) {
        return ed.tabClose(undefined, PANEL);
      }
      topPane.current = Math.max(topPane.current, ...panes(lay.current));
      const next = close(lay.current, id);
      if (!next) {
        return quit(force);
      }
      if (force) {
        ed.killTerm(id);
      } // :q! ends a shell; :q only hides it
      const ids = panes(lay.current),
        i = ids.indexOf(id);
      const target = ids[i + 1] ?? ids[i - 1]; // like Vim: the next window, else the previous
      if (id === ed.active) {
        ed.focus(target);
      } // panes are siblings, so target stays mounted
      lay.current = next; // a second close in the same tick builds on this one, like splitPane
      setLayout(next);
    };

    // Split panes only; from the panel, the split pane used last is split.
    const splitPane = (dir: "row" | "col", term?: TermOptions, at?: number, before = false) => {
      const from = at ?? (ed.active === PANEL ? lastSplit.current : ed.active);
      const nid = (topPane.current = Math.max(topPane.current, ...panes(lay.current)) + 1);
      if (term) {
        termFor.current.set(nid, term);
      } else {
        splitFrom.current.set(nid, from);
      }
      // lay.current is only updated by the next render; a second split in the same tick must build on this one
      lay.current = split(lay.current, from, dir, nid, before);
      setLayout(lay.current);
      return nid;
    };

    // A shell that exits closes its pane (Editors finds the pane, it may have moved); the last pane turns back into an editor.
    mdLinks.open = (p) => run("file.open", p);
    setDropHandler((path, id, zone, fromPane) => {
      const isPanel = fromPane === PANEL;
      const isTerm = path.startsWith("term://");
      const termTitle = path.slice(7);

      if (fromPane === id && (zone === "center" || id === PANEL)) {
        ed.focus(id);
        return;
      }

      if (isTerm) {
        const fromId = isPanel ? PANEL : fromPane;
        if (id === PANEL) {
          const ok = ed.moveTerminal(fromId, PANEL, termTitle);
          if (ok) {
            setPanel("shown");
            ed.focus(PANEL);
            say("Moved terminal to bottom panel");
          }
          return;
        }

        if (zone !== "center") {
          const newPane = splitPane(
            zone === "left" || zone === "right" ? "row" : "col",
            undefined,
            id,
            zone === "left" || zone === "top",
          );
          // the panel stays until the new pane has taken its shell over: unmounting it first would end the shell
          moveTermNext.current.set(newPane, { fromId, title: termTitle });
        } else {
          const ok = ed.moveTerminal(fromId, id, termTitle);
          if (ok) {
            if (isPanel && !ed.tabPaths(PANEL).length) {
              setPanel(null);
              setMax(false);
            }
            ed.focus(id);
            say("Moved terminal to editor tab");
          }
        }
        return;
      }

      if (zone !== "center") {
        openNext.current.set(
          splitPane(zone === "left" || zone === "right" ? "row" : "col", undefined, id, zone === "left" || zone === "top"),
          path,
        );
        return;
      }
      ed.focus(id);
      ed.open(path, id).then(
        (opened) => opened !== null && ed.focus(id),
        (e) => fail(errText(e)),
      );
    });
    ed.onPanelTabs = (list, cur) => setPanelTabs({ list, cur });
    ed.onTermExit = (id) => {
      if (id === PANEL) {
        const focused = ed.active === PANEL;
        setPanel(null);
        setMax(false);
        if (focused) {
          ed.focus(lastSplit.current);
        }
        return;
      }
      return panes(lay.current).length > 1 ? void closePane(true, id) : ed.replace(id);
    };
    ed.onTabMenu = (at, path, id) => {
      const items: MenuItem[] = [{ label: "Close", run: () => void ed.tabClose(path, id) }];
      if (path.startsWith("term://")) {
        items.push({
          label: "Move to bottom panel",
          run: () => {
            const title = path.slice(7);
            const cwd = ed.termCwd(id) || undefined;
            const fresh = panelRef.current === null;
            setPanel("shown");
            requestAnimationFrame(() => {
              const moved = ed.moveTerminal(id, PANEL, title);
              if (!moved) {
                ed.replace(PANEL, { ws: ws.id, dir: cwd }, true);
              } else if (fresh) {
                // opening the panel started a shell nobody asked for
                for (const other of ed.tabPaths(PANEL)) {
                  if (other !== path) {
                    void ed.tabClose(other, PANEL);
                  }
                }
              }
              ed.focus(PANEL);
              say("Moved terminal to bottom panel");
            });
          },
        });
      } else {
        items.push(
          {
            label: "Close others",
            run: async () => {
              await ed.open(path, id); // the kept tab is the shown one, so closing the others never moves the view
              for (const p of ed.tabPaths(id)) {
                if (p !== path && !p.startsWith("term://")) {
                  await ed.tabClose(p, id);
                }
              }
            },
          },
          { label: "Copy relative path", run: () => void backend.copy(path).then(() => say(`Copied "${path}"`)) },
          { label: "Reveal in Finder", run: () => void files.reveal(path).catch((e) => fail(errText(e))) },
        );
      }
      setTabMenu({ ...at, items });
    };
    ed.onPaneClose = (id) => {
      ed.focus(id);
      void run("pane.close");
    };
    ed.onPlus = (at, id) => setPlus((p) => (p?.id === id ? null : { x: at.right, y: at.bottom, id }));
    // An empty editor pane (no file) is taken over, otherwise the terminal splits off to the right.
    const termSplit = (cmd?: string, more?: Partial<TermOptions>) => {
      const target = ed.active === PANEL ? lastSplit.current : ed.active;
      const dir = cmd ? undefined : ed.termCwd(ed.active) || undefined; // a shell opens where the one in focus is (OSC 7)
      if (ed.isEmpty(target)) {
        return ed.replace(target, { ws: ws.id, cmd, dir, ...more });
      }
      splitPane("row", { ws: ws.id, cmd, dir, ...more });
    };

    ed.onTermLink = (rel, path, line, col) => {
      if (rel === null) {
        return fail(`"${path}" is outside this folder`);
      }
      ed.openAt(rel, line, (col ?? 1) - 1).catch((e) => fail(errText(e)));
    };

    ed.onRunInTerminal = async (args) => {
      const { cmd, ...opts } = runInTerminalOptions(args);
      termSplit(cmd, opts);
      return { processId: 1000 };
    };

    // The pane goes only if it shows a comparison and holds nothing else; a shell or other files in it keep it.
    // (A side pane also lists the file itself: the split showed it before the snapshot opened.)
    const closeSide = async (id: number, sidePath: string) => {
      const real = diffSide(sidePath)?.real;
      if (!ed.isTerm(id) && diffSide(ed.pathOf(id) ?? "") && ed.tabPaths(id).every((t) => t === real || diffSide(t))) {
        await closePane(true, id);
      } else {
        await ed.tabClose(sidePath, id);
      }
    };

    // One comparison of a file at a time (the file pane has one set of marks): opening another kind closes the open one.
    const closeSides = async (path: string) => {
      for (const p of [`head://${path}`, `idx://${path}`, `stage://2/${path}`, `stage://3/${path}`]) {
        const id = ed.findPaneWithPath(p);
        if (id !== null && panes(lay.current).includes(id) && panes(lay.current).length > 1) {
          await closeSide(id, p);
        }
      }
    };

    // The same split against HEAD or against the index; an open one of that kind closes.
    const diffSplit = async (scheme: "head" | "idx", path: string) => {
      const sidePath = `${scheme}://${path}`;
      const existing = ed.findPaneWithPath(sidePath);
      if (existing !== null && panes(lay.current).includes(existing)) {
        if (panes(lay.current).length > 1) {
          await closeSide(existing, sidePath);
          return;
        }
      }
      await closeSides(path);
      try {
        await (scheme === "head" ? files.gitHead(path) : files.gitIndex(path));
      } catch (e) {
        fail(`${scheme === "head" ? "HEAD" : "Index"} version not available for ${path}: ${errText(e)}`);
        return;
      }
      if (ed.isReading()) {
        ed.toggleReading(); // it would hide this side of the diff
      }
      const nid = splitPane("row", undefined, ed.active, true);
      openNext.current.set(nid, sidePath);
    };
    ed.onDiffSplit = (path) => diffSplit("head", path);
    ed.onDiffIndex = (path) => diffSplit("idx", path);

    ed.onMergeView = (path) => {
      // the file's pane, found once the old sides (and a HEAD or index split with the focus) are closed
      let mergeFile = ed.active;
      return toggleMergeView(path, {
        isOpen: () => [2, 3].some((n) => ed.findPaneWithPath(`stage://${n}/${path}`) !== null),
        closeSides: async () => {
          await closeSides(path);
          mergeFile = pickFilePane(
            panes(lay.current),
            ed.active,
            (id) => ed.pathOf(id) === path,
            (id) => ed.tabPaths(id).includes(path),
          );
        },
        stage: (n) => files.gitStage(path, n),
        fail,
        showFile: async () => {
          if (mergeFile === PANEL) {
            mergeFile = lastSplit.current;
          }
          if (ed.pathOf(mergeFile) !== path) {
            await ed.open(path, mergeFile);
          }
          if (ed.isReading(mergeFile)) {
            // reading view would hide the conflicts
            ed.toggleReading(mergeFile);
          }
        },
        openSide: (sidePath, before) => {
          openNext.current.set(splitPane("row", undefined, mergeFile, before), sidePath);
        },
      });
    };

    // A commit's file: before on the left, after on the right. Open sides keep their pane, whichever has the focus.
    ed.onDiffRev = async (hash, f) => {
      const { left, right } = revSides(hash, f);
      // the paths alone cannot tell a rename from two files of one commit, so the pair is named here
      ed.pairRevSides(left, right);
      const sidePane = (base: boolean) =>
        panes(lay.current).find((id) => parseRev(ed.pathOf(id) ?? "")?.rev.endsWith("^") === base);
      const before = sidePane(true),
        after = sidePane(false);
      const plan = revPanePlan(left, right, before, after);
      if (ed.isReading()) {
        // it would hide this side of the diff
        ed.toggleReading();
      }
      try {
        // a text diff on both sides: an image or Markdown side must not open its viewer
        const first = await ed.open(plan.first.path, plan.first.pane, true);
        if (first === null) {
          return; // the pane opened something else while this side loaded
        }
        if (plan.keep) {
          await ed.open(plan.second.path, plan.second.pane, true);
          ed.dropRevTabs([left, right]); // both reused panes show the new sides now
          ed.syncScroll(ed.active);
          return;
        }
        // The reused pane shows the new side; an extra pane keeps what it displayed, so drop after the open.
        ed.dropRevTabs([left, right]);
        const nid = splitPane("row", undefined, first, plan.splitBefore);
        openNext.current.set(nid, plan.second.path);
      } catch (e) {
        fail(`Could not open the diff of ${f.path}: ${errText(e)}`);
      }
    };

    // A terminal as a tab of the active pane, beside its files; the panel and unusual panes get a split instead.
    const termTab = (cmd?: string) => {
      if (ed.active === PANEL) {
        return ed.replace(PANEL, { ws: ws.id, cmd, dir: cmd ? undefined : ed.termCwd(PANEL) || undefined }, true);
      }
      if (ed.active <= 0) {
        return termSplit(cmd);
      }
      ed.replace(ed.active, { ws: ws.id, cmd, dir: cmd ? undefined : ed.termCwd(ed.active) || undefined }, true);
    };

    const togglePanel = () => {
      const p = panelRef.current;
      if (p === "shown") {
        setPanel("hidden");
        setMax(false);
        return ed.focus(lastSplit.current);
      }
      setPanel("shown");
      if (p === "hidden") {
        requestAnimationFrame(() => ed.focus(PANEL));
      } // after display:none is gone; a new one focuses itself
    };

    const move = (d: Dir) => {
      if (inTree()) {
        return d === "right" && ed.focus(ed.active);
      }
      if (ed.active === PANEL) {
        return d === "up" && ed.focus(lastSplit.current);
      }
      const n = neighbor(lay.current, ed.active, d);
      if (n !== null) {
        ed.focus(n);
      } else if (d === "left") {
        tree.current?.focus();
      } else if (d === "down" && panelRef.current === "shown") {
        ed.focus(PANEL);
      }
    };

    // <C-w>+/-/</>; on the panel only the height changes.
    const grow = (dir: "row" | "col", d: number) => {
      if (ed.active === PANEL) {
        return dir === (dockRef.current === "right" ? "row" : "col") && setPanelH((h) => clampPanel(h + d));
      }
      setLayout(resize(lay.current, ed.active, dir, d));
    };

    const toggleMax = () => {
      if (panelRef.current !== "shown") {
        togglePanel();
      }
      setMax((m) => !m);
      requestAnimationFrame(() => ed.focus(PANEL));
    };

    const prompt: Ctx["prompt"] = (title, initial, act) => {
      const back = inTree();
      setPicker({
        title,
        initial,
        query: async (q) => (q.trim() ? [{ label: q.trim() }] : []),
        pick: (it) =>
          void act(it.label).then(
            () => back && tree.current?.focus(),
            (e) => fail(errText(e)),
          ),
      });
    };
    const c: Ctx = {
      ws,
      files,
      ed,
      dbg,
      agent,
      agentPanel: {
        show: () => showAgent(true),
        toggle: () => showAgent(!agentOpenRef.current),
      },
      qf,
      tree,
      run,
      say,
      fail,
      setPicker,
      prompt,
      closePane,
      task: (t, o) => runTask(t, false, o?.onText, o?.replay),
      tasks: () => loadTasks(),
    };
    const q = quickfixTools(c);

    // M52: a task runs in a split that stays open when it ends; file:line lines it printed go to the quickfix list.
    let lastTask: (() => void) | null = null;
    const loadTasks = () =>
      projectTasks(
        () => files.list(""),
        async (n) => (await files.readText(n)).content,
        settings().tasks,
      );
    // expand is off for generated commands, whose quoted file names may contain ${line} themselves
    const runTask = (
      { name, cmd: raw }: ProjectTask,
      expand = true,
      onText?: (text: string, done: boolean) => void,
      replay?: () => void,
    ) => {
      lastTask = replay ?? (() => runTask({ name, cmd: raw }, expand, onText)); // unexpanded, so <Space>rl uses the file that is active then
      const path = ed.current()?.path;
      const at = { file: path && !path.startsWith("/") ? path : undefined, line: ed.cursorLine() ?? undefined };
      let cmd: string | null;
      try {
        cmd = expand ? expandTask(raw, at) : raw;
      } catch (e) {
        return fail(`Task "${name}": ${(e as Error).message}`);
      }
      if (cmd === null) {
        return fail(`Task "${name}" needs an open file`);
      }
      say(`Task "${name}": ${cmd}`);
      let hadLiveProblems = false;
      termSplit(cmd, {
        onExit: () => {}, // keep the pane and its output
        onLiveOutput(text) {
          onText?.(text, false);
          const locs = parseWatcherProblems(text, ws.root);
          if (locs.length) {
            hadLiveProblems = true;
            q.set(`Task "${name}"`, locs, false, false);
          } else if (hadLiveProblems) {
            hadLiveProblems = false;
            q.set(`Task "${name}"`, [], false, false);
            say(`Task "${name}" compiled cleanly`);
          }
        },
        onOutput(text) {
          onText?.(text, true);
          const locs = parseWatcherProblems(text, ws.root);
          if (locs.length) {
            q.set(`Task "${name}"`, locs, false, false);
          } else if (!hadLiveProblems) {
            say(`Task "${name}" ended, no file:line in its output`);
          }
        },
      });
    };

    ed.onRunClick = (cmd) => runTask({ name: cmd, cmd }, false);

    // <Space>mp on .typ/.tex: the watcher runs as a task; the PDF opens beside the source once the first build has written it.
    const buildDoc = async (path: string, { cmd, pdf }: DocBuild) => {
      const openPdf = ed.findPaneWithPath(pdf);
      if (openPdf !== null) {
        return closePane(true, openPdf);
      }
      const from = ed.active;
      const slash = pdf.lastIndexOf("/");
      const [dir, name] = [pdf.slice(0, Math.max(slash, 0)), pdf.slice(slash + 1)];
      const alreadyExists = (await files.list(dir).catch(() => [])).some((e) => e.name === name);

      runTask({ name: `Build ${path}`, cmd }, false);

      if (alreadyExists) {
        return void openNext.current.set(splitPane("row", undefined, from), pdf);
      }

      for (let i = 0; i < 40; i++) {
        if ((await files.list(dir).catch(() => [])).some((e) => e.name === name)) {
          return void openNext.current.set(splitPane("row", undefined, from), pdf);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      fail(`No ${pdf} after 20 s: see the build terminal (typst, tectonic installed?)`);
    };

    const off = commands.register(
      ...fileCommands(c),
      ...findCommands(c, q),
      ...harpoonCommands(c),
      ...testCommands(c),
      ...lspCommands(c, q),
      ...gitCommands(c),
      ...debugCommands(c),
      ...agentCommands(c),
      ...viewCommands(c),
      {
        id: "ayaz.checkForUpdates",
        title: "Ayaz: Check for updates (:checkupdate)",
        async run() {
          say("Checking for updates...");
          try {
            const res = await updaterStore.check(true);
            if (res && res.available) {
              setShowUpdateDialog(true);
              say(`Update v${res.latestVersion} available!`);
            } else {
              say(`Ayaz is up to date (v${res?.currentVersion || "0.5.0"})`);
            }
          } catch (e) {
            fail(`Update check failed: ${e instanceof Error ? e.message : String(e)}`);
          }
        },
      },
      {
        id: "file.info",
        title: "File info: language, position, indentation",
        run: () => setCard(true),
      },
      {
        id: "view.cmdline",
        title: "Open command line (:)",
        run: () => run("find.commands", ":"),
      },
      {
        id: "view.zen",
        title: "Toggle Zen mode (<Space>uz, :zen)",
        run() {
          setZen((z) => {
            const next = !z;
            say(next ? "Zen mode on (exit with <Space>uz)" : "Zen mode off");
            return next;
          });
        },
      },
      {
        id: "md.preview",
        title: "Toggle preview in a split (Markdown, Typst, LaTeX, SVG, HTML)",
        run() {
          const b = ed.current();
          const doc = b && docBuild(b.path);
          if (b && doc) {
            return void buildDoc(b.path, doc);
          }
          if (!b) {
            return fail("No active file to preview");
          }

          const real = !b.path.includes("://") && !b.path.startsWith("/"); // not head://, docs:// or a library file
          const isMd = real && /\.md$/i.test(b.path);
          const isSvg = real && /\.svg$/i.test(b.path);
          const isHtml = real && /\.html?$/i.test(b.path);

          if (!isMd && !isSvg && !isHtml) {
            return fail("The preview is for Markdown, Typst, LaTeX, SVG and HTML files");
          }

          // Only a pane that still shows the preview may be closed, and never by force: the same pane id can hold an
          // editor again after <Space>mr, and force-closing the last pane would quit (discarding unsaved buffers).
          const open = [...previews.current].find((id) => ed.pathOf(id) === b.path && ed.isPreview(id));
          if (open !== undefined) {
            return closePane(false, open);
          }

          const from = ed.active;
          previewNext.current.add(splitPane("row", undefined, from));
        },
      },
      {
        id: "file.openSide",
        title: "Open file in a split on the right (Cmd/Ctrl+Enter in the file pickers)",
        run(a) {
          if (!a) {
            return fail("Pick a file with Cmd+Enter (Ctrl+Enter) in Find files, Recent files or Buffers");
          }
          openNext.current.set(splitPane("row"), a.replace(/^\.\//, ""));
        },
      },
      {
        id: "view.sidebar",
        title: "Toggle file tree (pinned beside the code)",
        run() {
          // from inside the drawer it keeps the tree that is already there
          if (peekRef.current && inTree()) {
            return pinSidebar(true);
          }
          const on = !sidebarOn.current;
          if (!on && document.activeElement?.closest(".sidebar")) {
            ed.focus(ed.active);
          }
          pinSidebar(on);
        },
      },
      { id: "app.quit", title: "Close window (:qa)", run: (a) => quit(bang(a).force) },
      {
        id: "app.quitAllSave",
        title: "Save all and close window (:wqa)",
        run: async (a) => {
          const force = bang(a).force;
          try {
            for (const b of ed.buffers.dirty()) {
              await ed.buffers.save(b, force);
              say(`"${b.path}" written`);
            }
            ed.emit();
          } catch (e) {
            return fail(errText(e));
          }
          saveNow();
          await backend.closeWindow();
        },
      },
      {
        id: "file.saveAll",
        title: "Save all files (:wa)",
        run: async (a) => {
          const force = bang(a).force;
          try {
            let count = 0;
            for (const b of ed.buffers.dirty()) {
              await ed.buffers.save(b, force);
              say(`"${b.path}" written`);
              count++;
            }
            if (count > 0) {
              ed.emit();
            } else {
              say("All files saved");
            }
          } catch (e) {
            fail(errText(e));
          }
        },
      },
      {
        id: "folder.switch",
        title: "Switch project (<Space>fp)",
        run: () =>
          setPicker({
            title: "Switch folder",
            footer: `Enter open · ${REMOVE_KEY} remove from list · type a path to open it`,
            async query(q) {
              const all = recentFolders();
              const recent = switchableFolders(all, ws.root).map((f) => ({
                label: f.name,
                hint: f.root.replace(HOME_RE, "~"),
                root: f.root,
                icon: folderIcon(false),
                action: { label: "✕", title: `Remove from list (${REMOVE_KEY})`, run: () => forgetFolder(f.root) },
              }));
              const needle = q.toLowerCase();
              const typed = typedFolder(q, all);
              const dialog = { label: "Open folder…", hint: OPEN_KEY, icon: folderIcon(true) };
              const shown = recent
                .filter((it) => !needle || it.label.toLowerCase().includes(needle) || it.hint.toLowerCase().includes(needle))
                .slice(0, FOLDER_ROWS);
              if (!needle) {
                return [dialog, ...shown];
              }
              // a folder whose path ends in the typed text is meant by it; a longer sibling comes after the typed path
              const meant = shown.filter((it) => [it.root, it.hint].some((p) => p.toLowerCase().endsWith(needle)));
              return [
                ...meant,
                ...(typed ? [{ label: `Open ${q.trim()}`, hint: "path", root: typed, icon: folderIcon(false) }] : []),
                ...shown.filter((it) => !meant.includes(it)),
                dialog,
              ];
            },
            // the global key is off while a picker is open
            key: {
              match: (e) =>
                e.key.toLowerCase() === "o" && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.metaKey),
              run: () => void switchProject(null),
            },
            pick: (it) => switchProject((it as { root?: string }).root ?? (it.hint === OPEN_KEY ? null : it.label)),
          }),
      },
      { id: "folder.open", title: `Open folder… (${OPEN_KEY})`, run: () => void switchProject(null) },
      { id: "pane.close", title: "Close pane (:q)", run: (a) => closePane(bang(a).force) },
      { id: "pane.splitDown", title: "Split pane down (:split)", run: () => splitPane("col") },
      { id: "pane.splitRight", title: "Split pane right (:vsplit)", run: () => splitPane("row") },
      {
        id: "pane.next",
        title: "Go to next pane (<C-w>w)",
        run() {
          const ids = panes(lay.current);
          ed.focus(ids[(ids.indexOf(ed.active) + 1) % ids.length]);
        },
      },
      {
        id: "pane.only",
        title: "Close all other panes (:only, <C-w>o)",
        run() {
          const ids = panes(lay.current);
          const keep = ids.includes(ed.active) ? ed.active : ids.includes(lastSplit.current) ? lastSplit.current : ids[0];
          // One layout update: lay.current only follows after a render, so closePane in a loop would undo itself.
          let next = lay.current;
          for (const id of ids) {
            if (id !== keep) {
              next = close(next, id) ?? next;
            }
          }
          ed.focus(keep);
          setLayout(next);
        },
      },
      { id: "pane.left", title: "Go to left pane", run: () => move("left") },
      { id: "pane.down", title: "Go to pane below", run: () => move("down") },
      { id: "pane.up", title: "Go to pane above", run: () => move("up") },
      { id: "pane.right", title: "Go to right pane", run: () => move("right") },
      { id: "pane.taller", title: "Pane taller (<C-w>+)", run: () => grow("col", STEP) },
      { id: "pane.shorter", title: "Pane shorter (<C-w>-)", run: () => grow("col", -STEP) },
      { id: "pane.wider", title: "Pane wider (<C-w>>)", run: () => grow("row", STEP) },
      { id: "pane.narrower", title: "Pane narrower (<C-w><)", run: () => grow("row", -STEP) },
      { id: "pane.equal", title: "Equal pane sizes (<C-w>=)", run: () => setLayout(equalize(lay.current)) },
      { id: "term.maximize", title: "Maximize terminal panel", run: toggleMax },
      {
        id: "tree.focus",
        title: "Focus file tree",
        run() {
          const opening = !sidebarOn.current;
          flushSync(() => setSideTab("files"));
          showDrawer();
          tree.current?.focus();
          // the drawer opens on the file you are in
          const path = ed.current()?.path;
          if (opening && path && !path.startsWith("/") && !path.includes("://")) {
            void tree.current?.reveal(path);
          }
        },
      },
      {
        id: "git.status",
        title: "Show Git changes in sidebar (<Space>gs)",
        run() {
          showDrawer();
          setSideTab("git");
        },
      },
      {
        id: "git.toggleHistory",
        title: "Show or hide git history",
        async run() {
          // written to settings.json, so the settings page shows the same switch
          try {
            await backend.configFolder(); // creates the explained file if there is none
            const text = await backend.settings();
            const on = !(text.trim() ? parseSettings(text) : DEFAULTS).gitHistory;
            const next = writeSettings(text, { gitHistory: on ? undefined : false });
            parseSettings(next);
            await backend.saveSettings(text, next);
            setGitHistory(on);
            if (on) {
              showDrawer();
              setSideTab("git");
            }
            say(on ? "Git history shown" : "Git history hidden (turn it on again in Settings, Window)");
          } catch (e) {
            fail(errText(e));
          }
        },
      },
      {
        id: "git.toggleGraphLines",
        title: "Toggle git graph lines",
        run() {
          const lines = !graphLinesRef.current;
          graphLinesRef.current = lines;
          setGraphLines(lines);
          try {
            localStorage.setItem("ayaz.gitGraph", lines ? "on" : "off");
          } catch {
            /* a convenience */
          }
          say(lines ? "Git graph lines on" : "Git graph lines off");
        },
      },
      {
        id: "ayaz.whatsNew",
        title: "What's new in Ayaz (Feature highlights)",
        run: () => setShowWhatsNew(true),
      },
      {
        id: "app.docs",
        title: "Docs (<F1>, :help, :help <topic>)",
        async run(a) {
          if (a) {
            const doc = (await import("../docs/docsData")).findDoc(a);
            if (doc) {
              openDocs(doc.id);
            } else {
              run("app.docsTopics", a);
            }
          } else {
            openDocs(true);
          }
        },
      },
      {
        id: "app.docsTopics",
        title: "Docs: find topic",
        run: (a) =>
          setPicker({
            title: "Docs",
            initial: a,
            placeholder: "Filter topics",
            async query(q) {
              const ql = q.toLowerCase();
              const { DOC_ITEMS } = await import("../docs/docsData");
              return DOC_ITEMS.filter((d) => d.title.toLowerCase().includes(ql) || d.id.includes(ql)).map((d) => ({
                label: d.title,
                hint: d.id,
              }));
            },
            pick: (it) => openDocs(it.hint ?? true),
          }),
      },
      {
        id: "term.dock",
        title: "Move terminal panel (bottom, right, top)",
        run: () => setDock((d) => DOCKS[(DOCKS.indexOf(d) + 1) % DOCKS.length]),
      },
      { id: "term.panel", title: "Toggle terminal panel", run: togglePanel },
      { id: "term.float", title: "Toggle floating scratch terminal (<Space>tf)", run: toggleFloatTerm },
      {
        id: "term.send",
        title: "Send line or selection to terminal (<Space>ts)",
        run() {
          const v = ed.activeView();
          if (!v) {
            return fail("No active editor");
          }
          const { empty, from, to } = v.state.selection.main;
          let text = "";
          if (!empty) {
            text = v.state.sliceDoc(from, to);
          } else {
            const line = v.state.doc.lineAt(from);
            text = line.text;
            if (line.number < v.state.doc.lines) {
              const nextLine = v.state.doc.line(line.number + 1);
              v.dispatch({ selection: { anchor: nextLine.from } });
            }
          }
          if (!text.trim()) {
            return;
          }
          if (floatTerm && floatHandle.current) {
            floatHandle.current.input(text.endsWith("\n") ? text : text + "\n");
            return say("Sent to scratch terminal");
          }
          const sent = ed.sendToTerm(text);
          if (!sent) {
            togglePanel();
            setTimeout(() => {
              ed.sendToTerm(text);
            }, 150);
          }
          say("Sent to terminal");
        },
      },
      { id: "term.tab", title: "Terminal in a tab (<Space>tt)", run: termTab },
      { id: "term.split", title: "Terminal in a split (:terminal)", run: () => termSplit() },
      {
        id: "term.moveToEditor",
        title: "Move panel terminal to editor tab (<Space>to)",
        run() {
          const cwd = ed.termCwd(PANEL) || undefined;
          const target = lastSplit.current > 0 ? lastSplit.current : 1;
          setPanel("hidden");
          setMax(false);
          ed.replace(target, { ws: ws.id, dir: cwd }, true);
          ed.focus(target);
          say("Moved terminal to editor tab");
        },
      },
      {
        id: "term.moveToPanel",
        title: "Move terminal to bottom panel",
        run() {
          if (ed.active <= 0 || !ed.isTerm(ed.active)) {
            return fail("Active tab is not a terminal");
          }
          const cwd = ed.termCwd(ed.active) || undefined;
          const cur = ed.currentTab(ed.active);
          if (cur) {
            void ed.tabClose(cur, ed.active);
          }
          setPanel("shown");
          ed.replace(PANEL, { ws: ws.id, dir: cwd }, true);
          ed.focus(PANEL);
          say("Moved terminal to bottom panel");
        },
      },
      {
        id: "term.lazygit",
        title: "lazygit",
        // One lazygit: it is shown again if running. A new one is a tab of the active pane; files open beside it, drag them to a side.
        run() {
          const lg = ed.termTitled("lazygit");
          if (lg?.pane !== undefined) {
            return ed.focus(lg.pane);
          }
          if (lg) {
            return void ed
              .open(`term://${lg.title}`, ed.active > 0 ? ed.active : lastSplit.current)
              .catch((e) => fail(errText(e)));
          }
          termTab("lazygit");
        },
      },
      {
        id: "task.run",
        title: "Run a task (settings.json, Makefile, Taskfile, .vscode/tasks.json)",
        async run() {
          const tasks = await loadTasks();
          if (!tasks.length) {
            return fail('No tasks yet: add "tasks" to settings.json (Cmd+,) a Makefile, Taskfile.yml or .vscode/tasks.json');
          }
          setPicker({
            title: "Run task",
            query: async (q) =>
              tasks.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).map((t) => ({ label: t.name, hint: t.cmd })),
            pick: (it) => runTask(tasks.find((t) => t.name === it.label)!),
          });
        },
      },
      {
        id: "task.last",
        title: "Run the last task again",
        run: () => (lastTask ? lastTask() : fail("No task run yet: <Space>rr")),
      },
      { id: "term.normal", title: "Terminal normal mode", run: () => ed.termNormal() },
      {
        id: "find.commands",
        title: "Command palette",
        run: (a) => {
          const taskList = loadTasks();
          setPicker({
            title: "Commands",
            initial: a,
            footer: "Enter runs · type : for a Vim command · Esc closes",
            async query(q) {
              // ":" lists ex lines; with two or more characters the commands match too ("Terminal in a tab" runs it).
              const colon = q.startsWith(":");
              if (colon && q.slice(1).trim().length < 2) {
                return exItems(q);
              }
              if (colon) {
                q = q.slice(1);
              }
              const cs = commands.list();
              const byTitle = new Map(cs.map((c) => [c.title, c]));
              // The palette shows the same bindings as the Commands page: a key keymap.json removed stays out.
              const defaults = defaultKeymap();
              // The project's tasks sit among the commands as "Task: name".
              const tasks = new Map((await taskList).map((t) => [`Task: ${t.name}`, t]));
              const titles = [...byTitle.keys(), ...tasks.keys()];
              // Nothing typed: the commands you used last come first.
              const recent = recentCommands().filter((t) => titles.includes(t));
              const ms = q.trim()
                ? await backend.rank(titles, q, LIMIT)
                : // Nothing typed: the last few, or a fixed starter set on a fresh install; typing searches them all.
                  (recent.length
                    ? recent
                    : STARTER.map((id) => cs.find((c) => c.id === id)?.title ?? "").filter((t) => titles.includes(t))
                  )
                    .slice(0, 8)
                    .map((path) => ({ path, positions: [] }));
              const found = ms.map((m): Item => {
                const t = tasks.get(m.path);
                if (t) {
                  return { label: m.path, positions: m.positions ?? [], icon: commandIcon("task.run"), hint: t.cmd };
                }
                const cmd = byTitle.get(m.path)!;
                // The match positions count into the full title; the name is its start, so they still fit.
                return {
                  id: cmd.id,
                  label: splitTitle(cmd.title).name,
                  positions: m.positions ?? [],
                  icon: commandIcon(cmd.id),
                  binding: paletteKey(cmd.title, cmd.id, bindingsRef.current ?? [], defaults, isMac, isVim()),
                };
              });
              // A line that reads as an ex command ("w", "%s/a/b/") runs as one: first when it looks like one, else last.
              if (!q.trim()) {
                return found;
              }
              if (colon) {
                return isEx(q.trim()) ? [...exItems(`:${q}`), ...found] : [...found, ...exItems(`:${q}`)];
              }
              const ex: Item = { label: `:${q.trim()}`, hint: "ex" };
              return isEx(q.trim()) ? [ex, ...found] : [...found, ex];
            },
            pick: (it) => {
              if (it.label.startsWith(":")) {
                rememberEx(it.label.slice(1));
                return ed.ex(it.label.slice(1));
              }
              const c = commands.list().find((x) => x.id === it.id);
              rememberCommand(c?.title ?? it.label);
              const t = it.label.startsWith("Task: ") && taskList.then((l) => l.find((x) => `Task: ${x.name}` === it.label));
              if (t) {
                return void t.then((x) => x && runTask(x));
              }
              if (c) {
                run(c.id);
              }
            },
          });
        },
      },
      {
        id: "keymap.show",
        title: "Show all key bindings (:keymap)",
        run: () => {
          const bs = bindingsRef.current ?? [];
          const title = (id: string) => commands.list().find((c) => c.id === id)?.title ?? id;
          const row = (b: Binding) => `${b.keys}  ${title(b.command)}`;
          setPicker({
            title: "Keys",
            async query(q) {
              const rows = bs.map(row);
              const ms = q.trim() ? await backend.rank(rows, q, LIMIT) : rows.map((path) => ({ path, positions: [] }));
              return ms.map((m) => ({ label: m.path, positions: m.positions ?? [] }));
            },
            pick: (it) => {
              const b = bs.find((x) => row(x) === it.label);
              if (b) {
                run(b.command, b.arg);
              }
            },
          });
        },
      },
    );
    publishCommands(commands.list());

    if (settingsError()) {
      fail(settingsError(), true, "settings.json");
    }

    // The user's keymap.json goes on top of the defaults; a broken file keeps the defaults and says why.
    // Read again whenever it is saved, like settings.json.
    const loadKeymap = () =>
      backend.keymap().then(
        (text) => {
          let user: Binding[] = [];
          try {
            if (text.trim()) {
              user = parseUserKeymap(text, (id) => commands.has(id));
            }
            notify.dismissKey("keymap.json");
          } catch (e) {
            fail(errText(e), true, "keymap.json");
          }
          const all = withLeader(mergeKeymap(defaultKeymap(), user), user);
          const normal = all.filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(all);
        },
        (e) => {
          fail(errText(e), true, "keymap.json");
          const normal = defaultKeymap().filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(withLeader(defaultKeymap()));
        },
      );
    void loadKeymap();
    const offConfig = backend.onConfigChanged(async (file) => {
      if (file === "keymap.json") {
        return void loadKeymap();
      }
      if (file === "snippets.json") {
        loadSnippets(await backend.snippets().catch(() => ""));
        if (snippetsError()) {
          fail(snippetsError(), true, "snippets.json");
        } else {
          notify.dismissKey("snippets.json");
        }
        return;
      }
      loadSettings(await backend.settings().catch(() => ""));
      if (settingsError()) {
        fail(settingsError(), true, "settings.json");
      } else {
        notify.dismissKey("settings.json");
      }
      setSide(settings().sidebar);
      setGitHistory(settings().gitHistory);
      ed.settingsChanged();
    });
    return () => {
      off();
      offConfig();
    };
  }, [ed]);

  // The tree's colors; asked again on changes on disk and in the repository, one `git status` at a time and at most one
  // every GIT_GAP ms, so a build or a language server writing files costs a few runs, not one per watcher batch.
  const [git, setGit] = useState(() => gitMarks({}));
  const gitNow = useRef(git);
  gitNow.current = git;
  const loadGit = useMemo(
    () =>
      single(async () => {
        try {
          const s = await files.gitStatus();
          setGitStatus(s);
          setGit(() => gitMarks(s));
          setChanges(Object.values(s).filter((c) => c !== "!").length);
        } catch {
          // ignore outside repository
        }
      }, GIT_GAP),
    [files],
  );

  // The Git tab's per-file list: a second `git status`, so only while that tab is open.
  useEffect(() => {
    if (sideTab !== "git") {
      return;
    }
    let stale = false;
    files.gitDetailedStatus().then(
      (d) => !stale && setGitDetailed(d),
      () => !stale && setGitDetailed([]),
    );
    return () => {
      stale = true;
    };
  }, [sideTab, gitStatus, files]);

  // Changes on disk (git checkout, codegen, our own saves) reach the tree and the open buffers.
  useEffect(
    () =>
      backend.onFsChanged(ws.id, async (c) => {
        const paths = c.rescan ? null : (c.paths ?? []);
        tree.current?.refresh(paths);
        // Writes inside ignored folders (build output, caches) cannot change `git status`.
        if (!paths || paths.some((p) => gitNow.current(p) !== "!")) {
          loadGit();
        }
        const note = await ed.diskChanged(paths);
        if (note) {
          fail(note);
        }
      }),
    [ed, ws.id],
  );

  // Finder or Dock files dropped on the tree were copied (Go): the cursor goes to the first, failures are said. A big
  // copy shows its percentage in the status line until then.
  useEffect(() => {
    const progress = backend.onDropProgress(ws.id, (p) => setCopying((s) => copyProgress(s, p)));
    const dropped = backend.onDropped(ws.id, ({ id, paths, errors }) => {
      setCopying((s) => copyDone(s, id));
      if (paths?.length) {
        void tree.current?.reveal(paths[0]);
        say(paths.length === 1 ? `Copied "${paths[0]}"` : `Copied ${paths.length} items`);
      }
      if (errors?.length) {
        fail(errors.join("; "));
      }
    });
    return () => (progress(), dropped());
  }, [ws.id]);

  // A commit, checkout or fetch (lazygit in the terminal, too): new HEAD for the gutter, maybe a new branch and new
  // push/pull counts.
  useEffect(() => {
    let gen = 0; // two loads overlap: only the newest answer reaches the statusline
    const load = () => {
      const mine = ++gen;
      void files.gitBranch().then(setBranch, () => setBranch(""));
      void files.gitUpstream?.().then(
        (u) => mine === gen && setUpstream({ ahead: u.ahead, behind: u.behind }),
        () => mine === gen && setUpstream({ ahead: 0, behind: 0 }),
      );
      loadGit();
    };
    load();
    const off = backend.onGitChanged(ws.id, () => {
      load();
      setGitRev((r) => r + 1);
      ed.gitChanged();
    });
    return () => {
      gen++; // a late answer after the workspace changed stays out
      off();
    };
  }, [ed, ws.id]);

  // E/W counts for the status line, from every server of this folder.
  useEffect(() => {
    const store = diagnosticsFor(ws.id);
    setDiag(store.counts());
    return store.onChange(() => setDiag(store.counts()));
  }, [ws.id]);

  // Hot exit (M49): every 2 s, unsaved text goes to a swap outside the project. A failing write says so once.
  useEffect(() => {
    let failed = "";
    const t = setInterval(
      () =>
        void ed.buffers.syncSwaps().then(
          () => {
            if (failed) {
              failed = "";
              notify.dismissKey("swaps");
            }
          },
          (e) => {
            if (errText(e) !== failed) {
              fail(`Unsaved changes not backed up: ${(failed = errText(e))}`, true, "swaps");
            }
          },
        ),
      2000,
    );
    return () => clearInterval(t);
  }, [ed]);

  // Swaps a previous run left: one question per file whose text differs from disk. Esc keeps it for next time.
  useEffect(() => {
    let live = true;
    void files.swaps().then(
      async (list) => {
        const offer: typeof list = [];
        for (const s of list) {
          // null: the file is gone, so an empty swap may be the only trace of a file the user created
          const disk = await files.readText(s.path).then(
            (f) => lf(f.content),
            () => null,
          );
          if (disk !== null && disk === s.text) {
            await files.swapRemove(s.path);
          } else {
            offer.push(s);
          }
        }
        const next = () => {
          const s = offer.shift();
          if (!s || !live) {
            return;
          }
          setPicker({
            title: `"${s.path}" has unsaved changes from last time`,
            query: async () => [{ label: "Restore", hint: "as unsaved changes" }, { label: "Discard" }],
            pick: (_it, i) =>
              void (i === 0 ? restoreSwap(ed, s.path, s.text) : files.swapRemove(s.path)).catch((e) => fail(errText(e))),
            close: () => setTimeout(next), // after the picker that just closed is gone
          });
        };
        next();
      },
      (e) => fail(`Unsaved changes from last time: ${errText(e)}`, true),
    );
    return () => {
      live = false;
    };
  }, [ed]);

  // `ayaz file[:line]` from a terminal. With --wait (e.wait), the caller blocks until the file is closed here.
  const openFile = async (e: OpenEvent) => {
    let opened = true;
    try {
      if (e.line > 0) {
        await ed.openAt(e.path, e.line, Math.max(e.col - 1, 0));
      } else {
        await ed.open(e.path);
      }
    } catch (err) {
      opened = false;
      fail(errText(err));
    }
    if (e.wait) {
      if (opened) {
        await ed.whenClosed(e.path);
      }
      void backend.waitDone(e.wait);
    }
  };
  useEffect(() => backend.onOpen(ws.id, (e) => void openFile(e)), [ed]);

  // The window's close button: refuse while something is unsaved, like :qa.
  useEffect(
    () =>
      backend.onCloseRequest(ws.id, () => {
        const d = ed.buffers.dirty();
        if (!d.length) {
          saveNow();
          void backend.closeWindow();
          return;
        }

        const now = Date.now();
        // Double close attempt within 4 seconds forces close!
        if (now - lastCloseAttempt.current < 4000) {
          void quitRef.current(true);
          return;
        }
        lastCloseAttempt.current = now;

        notify.fail(`Unsaved changes in "${d[0].path}": click close again or :qa! to discard`, 5500, {
          label: "Discard & Close",
          run: () => void quitRef.current(true),
        });
      }),
    [ed],
  );

  const cdbToldRef = useRef(false);
  const lspToldRef = useRef<Set<string>>(new Set());
  useEffect(
    () =>
      backend.onLspStatus(ws.id, (s) => {
        if (s.lang === "agent") {
          return; // the agent session tells it itself
        }
        if (s.state === "missing") {
          setLspMissing((m) => new Set(m).add(s.lang));
          // once per server: every further file of that language only shows the status line hint
          if (firstMissing(lspToldRef.current, s.lang)) {
            notify.warn(`${s.command} not found in PATH, no language features from it. Install: ${installHint(s.lang)}`);
          }
        }
        // clangd guesses the flags without a compilation database: say it once, not on every file
        if (s.state === "nocdb" && !cdbToldRef.current) {
          cdbToldRef.current = true;
          notify.info("clangd: no compile_commands.json, flags are guessed", 8000);
        }
      }),
    [ws.id],
  );

  // Leaving the maximized panel (Ctrl-k, a picked file) brings the editors back.
  useEffect(() => {
    if (status.pane !== PANEL) {
      setMax(false);
    }
  }, [status.pane]);

  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  // Global chords everywhere; "normal" bindings in the tree and terminal normal mode; "terminal" ones in terminal mode.
  // Inside the editor, codemirror-vim runs the normal-mode bindings (and primes this Sequencer for prefixes).
  useEffect(() => {
    if (!bindings || picker || showDocs) {
      return;
    }
    const s = (seq.current = new Sequencer((b) => run(b.command, b.arg), showHints));
    // In the editor, Vim runs the normal bindings; this one only follows along for the hints.
    let shadowOn = false;
    const shadow = new Sequencer(
      () => {},
      (keys, next) => {
        shadowOn = keys.length > 0;
        showHints(keys, next);
      },
    );
    const of = (...cs: string[]) => bindings.filter((b) => cs.includes(b.context));
    const editorKeys = keysFor(bindings, "editor"),
      editorKeysVim = keysFor(bindings, "editor", true),
      normal = keysFor(bindings, "other"),
      terminal = keysFor(bindings, "terminal");
    const onKey = (e: KeyboardEvent) => {
      const k = keyName(e);
      const t = e.target as Element | null;
      const inEditor = !!t?.closest?.(".cm-editor");
      const term = t?.closest?.("[data-term]");
      const isEditable =
        !inEditor &&
        (t?.tagName === "INPUT" ||
          (!term &&
            (t?.tagName === "TEXTAREA" ||
              (t as HTMLElement)?.isContentEditable ||
              !!t?.closest?.("input, textarea, [contenteditable='true']"))));
      if (!k) {
        return;
      }
      if (nativeActivation(t, k)) {
        s.reset();
        shadow.reset();
        return;
      }
      if (isEditable) {
        s.reset();
        shadow.reset();
        return;
      }
      const list = inEditor
        ? isVim()
          ? editorKeysVim
          : editorKeys
        : term?.getAttribute("data-mode") === "terminal"
          ? terminal
          : normal;
      if (s.feed(k, list)) {
        e.preventDefault();
        e.stopPropagation();
        shadow.reset();
      } else if (inEditor && isVim() && (shadowOn || ed.vimIdle())) {
        shadow.feed(k, of("normal"));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      s.reset();
      shadow.reset();
      seq.current = null;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [bindings, picker, showDocs]);

  const tabHost = useCallback((el: HTMLDivElement | null) => ed.setTabHost(el), [ed]);

  // The file card stays until the next key or a click outside it. The key still does what it always does.
  useEffect(() => {
    if (!card) {
      return;
    }
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.(".filecard")) {
        setCard(false);
      }
    };
    window.addEventListener("keydown", close, true);
    window.addEventListener("mousedown", close, true);
    return () => {
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("mousedown", close, true);
    };
  }, [card]);

  if (!bindings) {
    return null;
  }

  const rs = rects(layout);
  const peekPane = status.pane > 0 ? status.pane : lastSplit.current;
  const paneStyle = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.w * 100}%`,
    height: `${r.h * 100}%`,
  });
  const modeLabels: Record<string, string> = {
    standard: "STANDARD",
    normal: "NORMAL",
    insert: "INSERT",
    visual: "VISUAL",
    replace: "REPLACE",
    terminal: "TERM",
    read: "READ",
    view: "VIEW",
  };
  const rawMode = status.mode || (isVim() ? "normal" : "standard");
  const modeKey = rawMode.trim().split(" ")[0].toLowerCase();
  const modeLabel = modeLabels[modeKey] || rawMode.toUpperCase();
  const modeTip = isVim() ? `Vim mode: ${modeLabel}` : `Standard mode: ${modeLabel}`;

  const mode = (
    <>
      <span className={`mode ${modeKey}`} title={modeTip}>
        {modeLabel}
      </span>
      {status.recording !== undefined && (
        <span className="recording" title="Recording a macro: q stops it">
          recording @{status.recording}
        </span>
      )}
    </>
  );
  const tip = (text: string, id: string) => {
    const keys = bindings.find((b) => b.command === id)?.keys;
    return keys ? `${text} (${keys})` : text;
  };
  const go = (id: string, arg?: string) => () => run(id, arg);
  const branchEl = branch && (
    <Seg
      className={`branch ${changes > 0 ? "changed" : "clean"}`}
      title={tip(`Git branch: ${branch}, click to switch`, "git.branch")}
      onPress={go("git.branch")}
    >
      {branch}
    </Seg>
  );
  const ft = status.path && !status.path.startsWith("term://") && !status.path.startsWith("debug://") ? extOf(status.path) : "";
  const server = status.path && serverFor(status.path)?.[1];
  const missing = !!server && lspMissing.has(server);
  const proseSupported = !!(status.path && proseLanguage(status.path));
  const proseMissing = lspMissing.has("harper");
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const palette = go("find.commands");
  const tool = (id: string, label: string, glyph: string) => (
    <IconButton key={id} glyph={glyph} label={label} tip={tip(label, id)} onPress={go(id)} />
  );
  // The tree's own buttons: the file commands act on the tree's cursor row while the tree has the focus.
  const sideTool = (label: string, id: string, icon: ReactNode, arg?: string) => (
    <IconButton
      icon={icon}
      label={label}
      onPress={() => {
        tree.current?.focus();
        run(id, arg);
      }}
    />
  );
  const diagnostics = (diag.errors > 0 || diag.warnings > 0) && (
    <Seg
      className="diag"
      onPress={go("lsp.diagnostics")}
      title={tip(`${plural(diag.errors, "error")}, ${plural(diag.warnings, "warning")}`, "lsp.diagnostics")}
    >
      <span className={diag.errors ? "e" : "e zero"}>{diag.errors}</span>
      <span className={diag.warnings ? "w" : "w zero"}>{diag.warnings}</span>
    </Seg>
  );
  const copy = copyLabel(copying);
  // The two corners under the pane in use. Left: mode and messages. Right: only what has something to say right now;
  // what merely describes the file is in the card (<C-g>).
  const corner = rs.get(status.pane) ?? rs.get(lastSplit.current) ?? { x: 0, w: 1 };
  const line = (
    <div className="corners" style={{ marginLeft: `${corner.x * 100}%`, width: `${corner.w * 100}%` }}>
      {mode}
      {branchEl}
      {branch && (
        <StatuslineGit
          changes={changes}
          ahead={upstream.ahead}
          behind={upstream.behind}
          onChanges={() => {
            setChangesRequest((n) => n + 1);
            run("git.status");
          }}
          onPush={go("git.push")}
          onPull={go("git.pull")}
        />
      )}
      <span className="meta">
        {debug !== "idle" && (
          <span className="debug" title="Debugger: <Space>dq stops it">
            DEBUG {debug}
          </span>
        )}
        {agentStatus !== "idle" && (
          <Seg className="lsp" onPress={go("agent.thread")} title="Agent: <Space>Ix stops it, <Space>It shows the thread">
            agent {agentStatus === "working" ? "working…" : agentStatus}
          </Seg>
        )}
        {server && missing && (
          <Seg className="lsp missing" onPress={palette} title={`${server} not found in PATH`}>
            {server} missing
          </Seg>
        )}
        {proseOn() && proseSupported && (proseMissing || !!status.prose) && (
          <Seg
            className="lsp"
            onPress={go("prose.toggle")}
            title={proseMissing ? `harper-ls not found in PATH` : tip("Prose check (harper-ls)", "prose.toggle")}
          >
            {proseMissing ? "prose: not installed" : `prose ${status.prose}`}
          </Seg>
        )}
        {status.search && (
          <Seg className="search" title="Match under the cursor / all matches of the last search">
            [{status.search}]
          </Seg>
        )}
        {status.selected && (
          <Seg className="selected" title="Selection">
            {status.selected}
          </Seg>
        )}
        {status.plain && <Seg title="A line over 20,000 characters: syntax highlighting is off for this file">plain text</Seg>}
        {status.info && <Seg className="info">{status.info}</Seg>}
        {copy && <Seg title={copy.title}>⇣ Copying {copy.percent}%</Seg>}
        {updateState === "ready" ? (
          <Seg className="update-ready" onPress={() => setShowUpdateDialog(true)} title="Update ready! Click to restart Ayaz">
            ↻ Restart to update
          </Seg>
        ) : updateState === "downloading" ? (
          <Seg
            className="update-downloading"
            onPress={() => setShowUpdateDialog(true)}
            title={`Downloading update: ${updateProgress?.percent ?? 0}%`}
          >
            ↓ {updateProgress?.percent ?? 0}%
          </Seg>
        ) : updateInfo?.available ? (
          <Seg
            className="update-available"
            onPress={() => setShowUpdateDialog(true)}
            title={`Update available: v${updateInfo.latestVersion} (click to view)`}
          >
            ↑ v{updateInfo.latestVersion}
          </Seg>
        ) : null}
        {diagnostics}
      </span>
    </div>
  );
  const isTerm = status.path?.startsWith("term://") ?? false;
  const facts: [string, ReactNode][] = [["File", isTerm ? `terminal ${status.path!.slice(7)}` : (status.path ?? "[No Name]")]];
  if (status.scopes) {
    facts.push([
      "Inside",
      status.scopes.map((sc, i) => (
        <button
          key={i}
          type="button"
          className="breadcrumb-scope"
          title={`Jump to ${sc.text}`}
          onMouseDown={(e) => {
            e.preventDefault();
            const v = ed.activeView();
            if (v) {
              v.dispatch({ selection: { anchor: sc.at }, effects: EditorView.scrollIntoView(sc.at, { y: "center" }) });
              v.focus();
            }
          }}
        >
          {sc.text}
        </button>
      )),
    ]);
  }
  facts.push(["Position", <span className="location">{status.info ?? `${status.line}:${status.col}`}</span>]);
  if (ft) {
    facts.push(["Language", <span className="filetype">{ft}</span>]);
  }
  if (status.indent) {
    facts.push(["Indent", status.indent]);
  }
  if (status.eol) {
    facts.push(["Line endings", status.eol]);
  }
  if (status.words !== undefined) {
    facts.push(["Words", plural(status.words, "word")]);
  }
  if (server) {
    facts.push(["Language server", missing ? `${server} (not found in PATH)` : server]);
  }
  return (
    <div
      className={`workbench${max && panel === "shown" ? " max" : ` dock-${dock}`}${sidebar ? ` sidebar-${side}` : " nosidebar"}${zen ? " zen" : ""}${panes(layout).length === 1 ? " single-pane" : ""}`}
      style={{ "--sidebar-w": `${sidebarW}px` } as React.CSSProperties}
      data-ws={ws.id}
    >
      {/* The top line: which project, which files. No bar of its own, it stands on the code's ground. */}
      <header className={peekShown ? "titlebar peeking" : "titlebar"}>
        <button
          type="button"
          className="titlebar-project"
          title="Open recent project (<Space>fp)"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            run("folder.switch");
          }}
        >
          <span className="titlebar-project-name">{ws.name}</span>
        </button>
        <div className="titlebar-tabs" ref={tabHost} />
        {peekShown && (
          <span className="titlebar-peek" title={peekShown}>
            {peekShown.slice(peekShown.lastIndexOf("/") + 1)}
          </span>
        )}
        <span className="titlebar-tools">
          {tool("find.commands", "Command palette", "\uf11c")}
          {tool("term.panel", "Terminal panel", "\uf120")}
          <IconButton icon={<Bot />} label="Agent" tip={tip("Agent", "agent.thread")} onPress={go("agent.thread")} />
          {tool("settings.open", "Settings", "\uf013")}
        </span>
      </header>
      <aside className={peek ? "sidebar drawer" : "sidebar"} hidden={!sidebar}>
        <div className="sidebar-edge" onDoubleClick={() => setSidebarW(SIDEBAR_W)}>
          <Handle
            dir="row"
            style={side === "right" ? { left: 0, top: 0, bottom: 0 } : { right: -3, top: 0, bottom: 0 }}
            onDrag={(e) => {
              if (!sidebarOn.current) {
                return;
              } // closed by this drag already
              const box = (e.currentTarget as HTMLElement).closest(".workbench")!.getBoundingClientRect();
              const w = side === "right" ? box.right - e.clientX : e.clientX - box.left;
              if (w >= SIDEBAR_CLOSE) {
                return setSidebarW(clampSidebar(w));
              }
              if (document.activeElement?.closest(".sidebar")) {
                ed.focus(ed.active);
              }
              // dragged shut, like Cmd+B; the width stays for next time
              pinSidebar(false);
            }}
          />
        </div>
        <div className="sidebar-title">
          <div className="sidebar-tabs">
            <button
              type="button"
              className={`sidebar-tab files ${sideTab === "files" ? "active" : ""}`}
              title="Files"
              aria-label="Files"
              onClick={() => setSideTab("files")}
            >
              <FolderOpen />
            </button>
            <button
              type="button"
              className={`sidebar-tab git ${sideTab === "git" ? "active" : ""}`}
              title="Git"
              aria-label="Git"
              onClick={() => setSideTab("git")}
            >
              <GitBranch />
              {changes > 0 && <span className="sidebar-tab-badge">{changes}</span>}
            </button>
          </div>
          <span className="sidebar-tools">
            {sideTab === "files" ? (
              <>
                {sideTool("New file", "file.new", <FilePlus />)}
                {sideTool("New folder", "file.new", <FolderPlus />, "dir")}
                <IconButton
                  icon={<ListChevronsDownUp />}
                  label="Collapse all folders"
                  onPress={() => tree.current?.collapseAll()}
                />
              </>
            ) : (
              <IconButton icon={<GitCommitHorizontal />} label="Open Lazygit (<Space>gg)" onPress={() => run("term.lazygit")} />
            )}
          </span>
        </div>
        {sideTab === "files" ? (
          <Tree
            ref={tree}
            files={files}
            onOpen={(p) => run("file.open", p)}
            git={git}
            onLeave={() => {
              setPeek(false);
              ed.focus(ed.active);
            }}
            onCommand={run}
            onShow={showDrawer}
            onCursor={(file) => {
              if (peekRef.current) {
                setPeekFile(file);
              }
            }}
          />
        ) : (
          <GitChanges
            status={gitStatus}
            detailedFiles={gitDetailed}
            branch={branch}
            ahead={upstream.ahead}
            behind={upstream.behind}
            pageRequest={changesRequest}
            onPageRequest={() => setChangesRequest(0)}
            onOpen={(p) => run("file.open", p)}
            onDiff={async (p) => {
              await run("file.open", p);
              run("git.diff");
            }}
            onDiffSplit={async (p) => {
              await run("file.open", p);
              run("git.diffSplit");
            }}
            onCommit={async (msg) => {
              try {
                await files.gitCommit(msg);
                loadGit();
                say(`Committed: ${msg.split("\n")[0]}`);
              } catch (e) {
                fail(errText(e));
                throw e;
              }
            }}
            onLeave={() => {
              setPeek(false);
              ed.focus(ed.active);
            }}
            onLazygit={() => run("term.lazygit")}
            onPush={() => run("git.push")}
            onPull={() => run("git.pull")}
            onFetch={() => run("git.fetch")}
            onBranch={() => run("git.branch")}
            onRebase={() => run("git.rebase")}
            loadLog={files.gitLog}
            onCommitAction={(action, commit) => void commitAction(files, say, fail, action, commit)}
            loadStashes={files.gitStashes}
            onStash={async (op, arg) => {
              const [call, done] = {
                push: [files.gitStashPush, "Changes stashed"],
                pop: [files.gitStashPop, "Stash brought back"],
                apply: [files.gitStashApply, "Stash applied, still in the list"],
                drop: [files.gitStashDrop, "Stash deleted"],
              }[op] as [(arg: string) => Promise<void>, string];
              try {
                await call(arg);
                say(done);
                return true;
              } catch (e) {
                fail(errText(e));
                return false;
              } finally {
                loadGit();
              }
            }}
            gitRev={gitRev}
            historyHidden={!gitHistory}
            graphLines={graphLines}
            onToggleHistory={() => run("git.toggleHistory")}
            onToggleGraph={() => run("git.toggleGraphLines")}
            loadCommitFiles={files.gitCommitFiles}
            onOpenRev={(hash, f) => void ed.diffRev(hash, f)}
            onError={(e) => fail(errText(e))}
            onStageFile={async (p) => {
              try {
                await files.gitStageFile(p);
                loadGit();
              } catch (e) {
                fail(errText(e));
              }
            }}
            onUnstageFile={async (p) => {
              try {
                await files.gitUnstageFile(p);
                loadGit();
              } catch (e) {
                fail(errText(e));
              }
            }}
            onDiscardFile={async (p) => {
              try {
                await files.gitDiscardFile(p);
                loadGit();
              } catch (e) {
                fail(errText(e));
              }
            }}
            onStageAll={async () => {
              try {
                await files.gitStageAll();
                loadGit();
              } catch (e) {
                fail(errText(e));
              }
            }}
            onUnstageAll={async () => {
              try {
                await files.gitUnstageAll();
                loadGit();
              } catch (e) {
                fail(errText(e));
              }
            }}
          />
        )}
      </aside>
      <div className="stage">
        <div className="panes" ref={panesEl} onFocusCapture={leaveDrawer}>
          {debug !== "idle" && (
            <div className="debug-toolbar" role="toolbar" aria-label="Debug step controls">
              <span className="debug-toolbar-status">{debug}</span>
              <button
                type="button"
                className="debug-toolbar-btn continue"
                title={debug === "paused" ? "Continue (F5, <Space>dc)" : "Pause (<Space>dc)"}
                aria-label="Continue"
                tabIndex={-1}
                onClick={() => run("debug.continue")}
              >
                {debug === "paused" ? "▶" : "⏸"}
              </button>
              <button
                type="button"
                className="debug-toolbar-btn next"
                title="Step Over (F10, <Space>dn)"
                aria-label="Step Over"
                tabIndex={-1}
                disabled={debug !== "paused"}
                onClick={() => run("debug.next")}
              >
                ↷
              </button>
              <button
                type="button"
                className="debug-toolbar-btn step-in"
                title="Step Into (F11, <Space>ds)"
                aria-label="Step Into"
                tabIndex={-1}
                disabled={debug !== "paused"}
                onClick={() => run("debug.stepIn")}
              >
                ↓
              </button>
              <button
                type="button"
                className="debug-toolbar-btn step-out"
                title="Step Out (Shift+F11, <Space>do)"
                aria-label="Step Out"
                tabIndex={-1}
                disabled={debug !== "paused"}
                onClick={() => run("debug.stepOut")}
              >
                ↑
              </button>
              <button
                type="button"
                className="debug-toolbar-btn callstack"
                title="Call Stack (<Space>dk)"
                aria-label="Call Stack"
                tabIndex={-1}
                disabled={debug !== "paused"}
                onClick={() => run("debug.callstack")}
              >
                ≡
              </button>
              <button
                type="button"
                className="debug-toolbar-btn variables"
                title="Variables (<Space>dv)"
                aria-label="Variables"
                tabIndex={-1}
                disabled={debug !== "paused"}
                onClick={() => run("debug.variables")}
              >
                {"{x}"}
              </button>
              <button
                type="button"
                className="debug-toolbar-btn stop"
                title="Stop (<Space>dq)"
                aria-label="Stop"
                tabIndex={-1}
                onClick={() => run("debug.stop")}
              >
                ■
              </button>
            </div>
          )}
          {[...rs].map(([id, r]) => (
            <Pane
              key={id}
              id={id}
              active={id === status.pane}
              covered={peekShown !== null && id === peekPane}
              style={paneStyle(r)}
              edge={{ left: r.x > 0, top: r.y > 0 }}
              mount={(el) => {
                const termMove = moveTermNext.current.get(id);
                moveTermNext.current.delete(id);

                if (termMove) {
                  splitFrom.current.delete(id);
                  termFor.current.delete(id);
                  ed.attach(id, el);
                  if (ed.moveTerminal(termMove.fromId, id, termMove.title)) {
                    if (termMove.fromId === PANEL && !ed.tabPaths(PANEL).length) {
                      setPanel(null);
                      setMax(false);
                    }
                    ed.focus(id);
                    say("Moved terminal to editor tab");
                  } else {
                    fail("The terminal could not be moved");
                  }
                  return () => {
                    previews.current.delete(id);
                    ed.detach(id, true);
                  };
                }

                const from = splitFrom.current.get(id);
                const cmd = unrestored.current.has(id) ? session?.terms[id] : undefined; // a terminal from the session
                ed.attach(
                  id,
                  el,
                  from,
                  termFor.current.get(id) ?? (cmd === undefined ? undefined : { ws: ws.id, cmd: cmd || undefined }),
                );
                splitFrom.current.delete(id);
                termFor.current.delete(id);
                if (previewNext.current.delete(id)) {
                  const fromPath = from !== undefined ? ed.pathOf(from) : undefined;
                  const kind = previewKindForPath(fromPath);
                  if (kind === "svg" && fromPath) {
                    ed.showViewer(id, fromPath);
                  } else if (kind === "html" && fromPath) {
                    ed.showViewer(id, PREVIEW + fromPath);
                  } else {
                    ed.toggleReading(); // the new pane is active; keep typing in the source
                  }
                  previews.current.add(id);
                  if (from !== undefined) {
                    ed.focus(from);
                    ed.syncScroll(from);
                  }
                }
                const side = openNext.current.get(id);
                openNext.current.delete(id);
                if (side) {
                  void ed.open(side, id, side.startsWith("rev://")).then(
                    (opened) => {
                      if (opened === null) {
                        return;
                      }
                      ed.focus(id);
                      ed.syncScroll(id);
                    },
                    (e) => fail(errText(e)),
                  );
                }
                let ready: Promise<unknown> = Promise.resolve();
                if (id === 1 && initial) {
                  ready = restore(id)
                    .then(() => ed.open(initial, 1))
                    .catch(() => {});
                } else if (session) {
                  ready = restore(id);
                } else if (id === 1) {
                  tree.current?.focus();
                } // no file open yet, so start in the tree
                // `ayaz file` started this window: its file opens on top of the restored session.
                if (id === 1) {
                  void ready
                    .catch(() => {})
                    .then(() => backend.takeOpen())
                    .then(
                      (e) => e && openFile(e),
                      () => {},
                    );
                }
                return () => {
                  previews.current.delete(id);
                  ed.detach(id, true);
                };
              }}
            />
          ))}
          {status.path === null && status.lines === 1 && status.col === 1 && panes(layout).length === 1 && (
            <StartHub
              name={ws.name}
              root={ws.root}
              branch={branch}
              changes={changes}
              files={ed.recent().slice(0, 5)}
              covered={peekShown !== null}
              keys={(id) => {
                const own = (bindings ?? []).filter((b) => b.command === id).map((b) => prettyKeys(b.keys, isMac));
                return mainKey(own, isVim());
              }}
              run={run}
              switchTo={switchProject}
            />
          )}
          {peek && sideTab === "files" && peekFile && peekFile !== status.path && rs.has(peekPane) && (
            <PeekPreview files={files} path={peekFile} style={paneStyle(rs.get(peekPane)!)} onShown={setPeekShown} />
          )}
          {borders(layout).map((b) => (
            <Handle
              key={`${b.path.join(".")}:${b.i}`}
              dir={b.dir}
              style={
                b.dir === "row"
                  ? { left: `${b.at.x * 100}%`, top: `${b.at.y * 100}%`, height: `${b.at.h * 100}%` }
                  : { top: `${b.at.y * 100}%`, left: `${b.at.x * 100}%`, width: `${b.at.w * 100}%` }
              }
              onDrag={(e) => {
                const box = panesEl.current!.getBoundingClientRect();
                const at =
                  b.dir === "row"
                    ? ((e.clientX - box.left) / box.width - b.r.x) / b.r.w
                    : ((e.clientY - box.top) / box.height - b.r.y) / b.r.h;
                setLayout((l) => setBorder(l, b.path, b.i, at));
              }}
            />
          ))}
        </div>
        {agentOpen && (
          <AgentPanel
            entries={agent.entries}
            status={agentStatus}
            agent={agentName(settings().agent.command)}
            options={agent.options}
            usage={agent.usage}
            onSet={(id, v) => void agent.setOption(id, v)}
            onOption={(id) => run("agent.option", id)}
            looking={
              status.path && !status.path.startsWith("/") && !status.path.includes("://")
                ? `${status.path.slice(status.path.lastIndexOf("/") + 1)}:${status.line}`
                : ""
            }
            input={agentInput}
            onAsk={(t) => run("agent.ask", t)}
            onStop={() => agent.cancel()}
            onNew={() => void agent.reset()}
            onSelect={() => run("agent.select")}
            onHistory={() => run("agent.history")}
            commands={agent.commands}
            find={async (q) =>
              (await files.find(q, 5, false)).map((m) => ({
                label: m.path,
                positions: m.positions ?? [],
                icon: fileIcon(m.path),
                dim: Array.from(m.path.slice(0, m.path.lastIndexOf("/") + 1)).length,
                dir: true,
              }))
            }
            selected={status.selected ?? ""}
            changed={agent.changed}
            heading={agent.title}
            mode={agent.mode}
            modes={agent.modes}
            onMode={(m) => void agent.setMode(m as "ask" | "auto" | "plan")}
            onKeep={() => run("agent.accept")}
            onUndo={() => run("agent.reject")}
            onClearSelection={() => {
              const v = ed.activeView();
              v?.dispatch({ selection: { anchor: v.state.selection.main.head } });
            }}
            onClose={() => showAgent(false, false)}
            onBack={() => ed.focus(ed.active)}
          />
        )}
      </div>
      {panel && (
        <div
          className="panel"
          onFocusCapture={leaveDrawer}
          ref={panelEl}
          hidden={panel === "hidden"}
          style={dock === "right" ? { width: `${panelH * 100}vw` } : { height: `${panelH * 100}vh` }}
        >
          <Handle
            dir={dock === "right" ? "row" : "col"}
            style={
              dock === "right"
                ? { top: 0, bottom: 0, left: 0 }
                : dock === "top"
                  ? { bottom: 0, left: 0, right: 0 }
                  : { top: 0, left: 0, right: 0 }
            }
            onDrag={(e) => {
              setMax(false);
              const r = panelEl.current!.getBoundingClientRect();
              setPanelH(
                clampPanel(
                  dock === "right"
                    ? (r.right - e.clientX) / window.innerWidth
                    : dock === "top"
                      ? (e.clientY - r.top) / window.innerHeight
                      : (r.bottom - e.clientY) / window.innerHeight,
                ),
              );
            }}
          />
          <header className="tabbar panel-head">
            <div className="panel-tabs">
              {panelTabs.list.map((path) => {
                const title = path.slice(7);
                return (
                  <button
                    key={path}
                    // a long row scrolls: the shell in use stays in sight
                    ref={path === panelTabs.cur ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
                    type="button"
                    className={`tab term${path === panelTabs.cur ? " active" : ""}`}
                    tabIndex={-1}
                    onMouseDown={(e) => {
                      if (e.button === 0) {
                        e.preventDefault();
                        void ed.open(path, PANEL);
                        startDrag(e, path, PANEL, title);
                      }
                    }}
                  >
                    <span className="tab-name">{title}</span>
                    <span
                      className="tab-close"
                      title="Close terminal"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void ed.tabClose(path, PANEL);
                      }}
                    />
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="tab-plus"
              tabIndex={-1}
              aria-label="New terminal"
              title={tip("New terminal", "term.tab")}
              onMouseDown={(e) => {
                e.preventDefault();
                ed.replace(PANEL, { ws: ws.id, dir: ed.termCwd(PANEL) || undefined }, true);
              }}
            >
              +
            </button>
            <span className="panel-tools">
              <IconButton
                glyph={"\ueab4"}
                label="Hide terminal panel"
                tip={tip("Hide terminal panel", "term.panel")}
                onPress={go("term.panel")}
              />
              <IconButton
                glyph={dock === "bottom" ? "\uf061" : dock === "right" ? "\uf062" : "\uf063"}
                label="Move terminal panel"
                tip="Move terminal panel (bottom, right, top)"
                onPress={go("term.dock")}
              />
              <IconButton
                glyph={max ? "\uf066" : "\uf065"}
                label="Maximize terminal panel"
                tip={tip("Maximize terminal panel", "term.maximize")}
                onPress={go("term.maximize")}
              />
            </span>
          </header>
          <Pane
            id={PANEL}
            active={status.pane === PANEL}
            style={{ inset: "var(--head) 0 0 0" }}
            edge={{ left: false, top: false }}
            mount={(el) => {
              ed.attach(PANEL, el, undefined, { ws: ws.id });
              return () => ed.detach(PANEL);
            }}
          />
        </div>
      )}
      <footer className="statusline" data-position={`${status.line}:${status.col}`}>
        {line}
      </footer>
      {card && (
        <dl className="filecard" aria-label="File info">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {plus && (
        <ContextMenu
          at={{ x: plus.x - 220, y: plus.y }}
          onClose={() => setPlus(null)}
          items={(
            [
              ["New file", "file.new", undefined, "\uea7f"],
              ["New folder", "file.new", "dir", "\uea80"],
              ["New terminal", "term.tab", undefined, "\uf120"],
            ] as const
          ).map(([label, id, arg, glyph]) => ({
            label,
            glyph,
            run: () => {
              ed.focus(plus.id);
              run(id, arg);
            },
          }))}
        />
      )}
      {tabMenu && <ContextMenu at={tabMenu} items={tabMenu.items} onClose={() => setTabMenu(null)} />}
      {hints && (
        <Hints keys={hints.keys} next={hints.next} title={(id) => commands.list().find((c) => c.id === id)?.title ?? id} />
      )}
      {picker && (
        <Picker
          source={picker}
          onQuery={(q) => remember(picker, q)}
          onClose={() => {
            setPicker(null);
            if (peekRef.current && sideTabRef.current === "files") {
              tree.current?.focus();
            } else if (!document.activeElement?.closest(".sidebar")) {
              ed.focus(ed.active);
            }
          }}
        />
      )}
      {floatMounted && (
        <div className="float-term-backdrop" hidden={!floatTerm} onClick={toggleFloatTerm}>
          <div className="float-term" role="dialog" aria-label="Scratch Terminal" onClick={(e) => e.stopPropagation()}>
            <header className="float-term-head">
              <span className="float-term-title">Scratch Terminal</span>
              <button type="button" className="tab-close" title="Close floating terminal (<Space>tf)" onClick={toggleFloatTerm} />
            </header>
            <div
              className="float-term-body"
              ref={(el) => {
                if (el && !floatHandle.current) {
                  floatHandle.current = openTerminal(el, {
                    ws: ws.id,
                    onOpenFile: ed.termLink,
                    onExit: () => {
                      setFloatTerm(false);
                      setFloatMounted(false);
                      floatHandle.current?.dispose();
                      floatHandle.current = null;
                    },
                  });
                  requestAnimationFrame(() => floatHandle.current?.focus());
                }
              }}
            />
          </div>
        </div>
      )}
      <Notifications />
      {showUpdateDialog && (
        <Deferred onFail={() => setShowUpdateDialog(false)}>
          <UpdateDialog onClose={() => setShowUpdateDialog(false)} />
        </Deferred>
      )}
      {showWhatsNew && (
        <Deferred onFail={() => setShowWhatsNew(false)}>
          <WhatsNewDialog version="v0.5.0" onClose={() => setShowWhatsNew(false)} />
        </Deferred>
      )}
      {showDocs && (
        <Deferred onFail={() => setShowDocs(false)}>
          <DocsHub
            initialDocId={typeof showDocs === "string" ? showDocs : undefined}
            onClose={() => {
              setShowDocs(false);
              ed.focus(lastActivePaneRef.current ?? ed.active);
            }}
            onCloseAutoFocus={() => {
              ed.focus(lastActivePaneRef.current ?? ed.active);
            }}
          />
        </Deferred>
      )}
    </div>
  );
}

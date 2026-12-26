import { isRemoteMode } from "../core/nativeBridge";
import { mdLinks } from "../editor/mdrender";
import { REVEAL_EVENT, type RevealDetail } from "../editor/breadcrumb";
import { setDropHandler } from "./dnd";
import { WelcomePage } from "./WelcomePage";
import { onTitlebarDoubleClick, WindowControls } from "./WindowControls";
import { finishSetup } from "./onboarding";
import { OnboardingPage } from "./OnboardingPage";
import { needsOnboarding, postponeOnboarding } from "./startPage";
import { lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftToLine,
  ArrowRightFromLine,
  Bot,
  ClipboardPaste,
  Copy,
  Crosshair,
  FilePlus,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  ListChevronsDownUp,
  PanelBottom,
  Pencil,
  Scissors,
  SearchCode,
  SquareDashedText,
  TextAlignStart,
  WandSparkles,
  X,
} from "lucide-react";
import { flushSync } from "react-dom";
import { backend, reconnectManager, type FileStatus, type Info, type OpenEvent } from "../core/backend";
import { Commands } from "../core/commands";
import {
  baseKeymap,
  isMac,
  keyName,
  keysFor,
  mergeKeymap,
  parseUserKeymap,
  resetOnFocus,
  Sequencer,
  viewerOwnsKey,
  withLeader,
  type Binding,
} from "../core/keymap";
import { lf, diffSide, parseRev, revSides, type Buffer } from "../core/buffers";
import { AgentLive, AgentPanel } from "./AgentPanel";
import { COMPONENT, PREVIEW, hasComponent, previewPath } from "../core/viewers";
import { expandTask, parseWatcherProblems, runInTerminalOptions, type ProblemBase } from "../core/tasks";
import type { DocBuild } from "../core/docBuild";
import { Quickfix } from "../core/quickfix";
import { hasLsp, installCommand, installHint, retryServer, setLspMessages } from "../editor/lsp";
import { firstMissing, warnMissing } from "./lspMissing";
import { onPacksChanged } from "../lang/packs";
import { offerPack } from "./packHint";
import { MARKET_EVENT, wishMarket } from "./marketWish";
import { SETTINGS_EVENT, isPage, settingsDraft } from "./pages";
import { diagnosticsFor } from "../editor/diagnostics";
import { projectTasks, type ProjectTask } from "../core/projectTasks";
import { installMarkJump, installPaletteKey, installVim } from "../editor/vim/setup";
import { openTerminal, type TermHandle, type TermOptions } from "../terminal/terminal";
import type { TermLauncher } from "../agent/terminals";
import { Statusline } from "./Statusline";
import { setStatus, subscribeStatus, useStatusPane, useStatusPath } from "./status";
import { Editors, PANEL, revPanePlan } from "./editors";
import {
  AgentLooking,
  WhenBlank,
  fileTabMenuItems,
  listenMenuCommands,
  nativeActivation,
  previewKindForPath,
  restoreSwap,
  tabMenuFile,
} from "./workbenchParts";
export { fileTabMenuItems, nativeActivation, previewKindForPath, restoreSwap, tabMenuFile } from "./workbenchParts";
import {
  borders,
  close,
  neighbor,
  panes,
  rects,
  resize,
  columnShare,
  setBorder,
  split,
  topStrips,
  type Dir,
  type Layout,
} from "./layout";
import { isVim, loadSettings, settings, settingsError } from "../core/settings";
import { loadSnippets, snippetsError } from "../core/snippets";
import { Picker, type PickerSource } from "./Picker";
import { fileIcon } from "../theme/icons";
import { Tree, type TreeHandle } from "./Tree";
import { GitChanges } from "./GitChanges";
import { gitMarks, single } from "./gitstatus";
import { copyDone, copyProgress, type DropCopies } from "./dropCopies";
import { allPanes, closeAway, MAX_SPACES, movePane, numbers, spaceOf, switchTo, type Desk } from "./workspaces";
import { loadSession, mergeBreakpoints, mergeCursors, saveSession, withoutCommands, type Session } from "./session";
import { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { errText, inTree, type Ctx } from "./commands/context";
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
import { updaterStore, type UpdateProgress, type UpdateState } from "../core/updater";
import { applyDiagText } from "./diagText";
import { mainKey, prettyKeys } from "./commandText";
import { publishCommands } from "./recentCommands";
import { appCommands } from "./commands/app";
import { folderCommands } from "./commands/folder";
import { containerCommands } from "./commands/container";
import { paneCommands } from "./commands/pane";
import { paletteCommands } from "./commands/palette";
import { isPluginCommand, pluginCommands, type PluginManifests } from "./commands/plugins";
import { uiPluginCommands, uiPluginHost } from "./commands/uiPlugins";
import { uiPlugins } from "../core/uiPlugins";
import { previewCommands } from "./commands/preview";
import { sidebarCommands } from "./commands/sidebar";
import { taskCommands } from "./commands/task";
import { DOCKS, termCommands, type Dock } from "./commands/term";
import { forget, remember } from "./resume";
import { startDrag } from "./dnd";
import { notify } from "../core/notifications";
import { Notifications } from "./Notifications";
import { Deferred } from "./Deferred";
import { CopilotDialog } from "./CopilotDialog";
import { PeekPreview } from "./PeekPreview";
import { copilot } from "../editor/copilot";

// Opened rarely: their own chunks, so the docs text and the dialogs don't weigh on the start.
const UpdateDialog = lazy(() => import("./UpdateDialog").then((m) => ({ default: m.UpdateDialog })));
const WhatsNewDialog = lazy(() => import("./WhatsNewDialog").then((m) => ({ default: m.WhatsNewDialog })));
const DocsHub = lazy(() => import("./DocsHub").then((m) => ({ default: m.DocsHub })));
import { Handle, Hints, Pane } from "./parts";
import { SIDEBAR_CLOSE, SIDEBAR_W, clampSidebar, useSidebarWidth } from "./sidebarWidth";
import { ContextMenu, IconButton, type MenuItem } from "../ui/ui";
import "./shell.css";

const clampPanel = (h: number) => Math.min(0.9, Math.max(0.1, h));

const GIT_GAP = 300; // ms between two `git status` runs while files keep changing

// One workspace: tree on the left, editor panes in splits, status line. Every action is a command (ADR-0010).
// onSwitch opens another folder in this window: a root from the recent list, or null for the folder dialog.
// initial: a file to open in pane 1 after the session is back.
// The editor, document and selection a clipboard command started from: async clipboard work must not land in
// another tab, pane or changed document.
export interface ClipboardOrigin {
  view: EditorView;
  buf: Buffer;
  doc: Text;
  from: number;
  to: number;
}

export function clipboardOrigin(ed: Pick<Editors, "current" | "activeView">, view: EditorView): ClipboardOrigin | null {
  const buf = ed.current();
  if (!buf || ed.activeView() !== view || !view.dom.isConnected || view.state.facet(EditorState.readOnly)) {
    return null;
  }
  const { from, to } = view.state.selection.main;
  return { view, buf, doc: view.state.doc, from, to };
}

export function clipboardOriginValid(ed: Pick<Editors, "current" | "activeView">, origin: ClipboardOrigin): boolean {
  const { view } = origin;
  return (
    view.dom.isConnected &&
    ed.activeView() === view &&
    ed.current() === origin.buf &&
    view.state.doc === origin.doc &&
    !view.state.facet(EditorState.readOnly)
  );
}

export function editorMenuItems(
  ops: {
    selected: boolean;
    editable: boolean;
    hasLsp: boolean;
    cut: () => void;
    copy: () => void;
    paste: () => void;
    selectAll: () => void;
    refactor: () => void;
    rename: () => void;
    definition: () => void;
    references: () => void;
    callers: () => void;
    callees: () => void;
    format: () => void;
  },
  mac = isMac,
): MenuItem[] {
  const mod = mac ? "⌘" : "Ctrl+";
  const canEditLsp = ops.editable && ops.hasLsp;
  return [
    { label: "Cut", icon: <Scissors />, hint: `${mod}X`, disabled: !ops.editable || !ops.selected, run: ops.cut },
    { label: "Copy", icon: <Copy />, hint: `${mod}C`, disabled: !ops.selected, run: ops.copy },
    { label: "Paste", icon: <ClipboardPaste />, hint: `${mod}V`, disabled: !ops.editable, run: ops.paste },
    { label: "Select all", icon: <SquareDashedText />, hint: `${mod}A`, sep: true, run: ops.selectAll },
    { label: "Refactor…", icon: <WandSparkles />, hint: `${mod}.`, sep: true, disabled: !canEditLsp, run: ops.refactor },
    { label: "Rename symbol", icon: <Pencil />, hint: "F2", disabled: !canEditLsp, run: ops.rename },
    { label: "Go to definition", icon: <Crosshair />, hint: "F12", disabled: !ops.hasLsp, run: ops.definition },
    {
      label: "Find references",
      icon: <SearchCode />,
      hint: mac ? "⇧F12" : "Shift+F12",
      disabled: !ops.hasLsp,
      run: ops.references,
    },
    { label: "Show callers", icon: <ArrowLeftToLine />, hint: "Space ci", disabled: !ops.hasLsp, run: ops.callers },
    {
      label: "Show called functions",
      icon: <ArrowRightFromLine />,
      hint: "Space co",
      disabled: !ops.hasLsp,
      run: ops.callees,
    },
    {
      label: "Format document",
      icon: <TextAlignStart />,
      hint: mac ? "⇧⌥F" : "Shift+Alt+F",
      disabled: !ops.editable,
      run: ops.format,
    },
  ];
}
export function Workbench({
  ws,
  onSwitch,
  initial,
  reopened,
}: {
  ws: Info;
  onSwitch(root: string | null): Promise<void> | void;
  initial?: string;
  reopened?: boolean;
}) {
  const files = useMemo(() => backend.files(ws.id), [ws.id]);
  // The status line lives in its own store: a cursor move must not re-render the tree, tabs and panes.
  const pane = useStatusPane();
  const path = useStatusPath();
  const lastSplit = useRef(1); // the split pane to go back to from the panel
  // how this folder looked last time
  const [session] = useState<Session | null>(() => {
    const s = loadSession(ws.root);
    return s && reopened ? withoutCommands(s) : s;
  });
  const ed = useMemo(() => {
    const e = new Editors(files, ws.root, ws.id, (s) => {
      if (s.pane !== PANEL) {
        lastSplit.current = s.pane;
      }
      setStatus(s);
    });
    e.setAway(
      Object.values(session?.rest ?? {}).flatMap((s) => panes(s.layout)),
      session?.active ?? 1,
    );
    e.cursors = session?.cursors ?? {};
    e.bps = session?.breakpoints ?? {};
    return e;
  }, [files, ws.root, ws.id]);
  // The window title names the open file and the folder, like VS Code: "main.go — ayaz".
  const titleFile = path && !path.includes("://") ? path.slice(path.lastIndexOf("/") + 1) : "";
  useEffect(() => {
    void backend.setTitle(titleFile ? `${titleFile} — ${ws.name}` : ws.name).catch(() => {});
  }, [titleFile, ws.name]);
  // An open Live Preview follows the component being edited. Only in a trusted project, and never with a prompt.
  useEffect(() => {
    const live = panes(lay.current).find((id) => ed.currentTab(id)?.startsWith(COMPONENT));
    if (live === undefined || !path || !hasComponent(path, ed.current()?.state.doc.toString() ?? "")) {
      return;
    }
    if (ed.currentTab(live) === COMPONENT + path) {
      return;
    }
    void files.previewTrusted(path).then(
      (trusted) => {
        if (trusted && ed.current()?.path === path && ed.currentTab(live)?.startsWith(COMPONENT)) {
          ed.swapLive(live, path);
        }
      },
      () => {},
    );
  }, [ed, files, path]);
  useEffect(() => forget, [ed]); // the last picker holds this folder's files
  useEffect(
    () =>
      onPacksChanged((changed) => {
        ed.languagesChanged(changed);
        // a server that was missing is asked for again, with the new pack's install hint
        for (const server of changed.map((p) => p.server)) {
          lspToldRef.current.delete(server);
          setLspMissing((m) => new Set([...m].filter((s) => s !== server)));
        }
      }),
    [ed],
  );
  useEffect(() => {
    // a file of this folder, not a diff, a revision or the docs
    if (path && !path.startsWith("/") && !path.includes("://")) {
      offerPack(path, notify, (id) => {
        wishMarket({ kind: "languages", query: id });
        showMarket();
      });
    }
  }, [path]);
  const showMarket = () => void ed.showMarket().catch((e) => notify.fail(errText(e)));
  // Settings' "Get more" and the app menu
  useEffect(() => {
    const show = () => showMarket();
    const settingsPage = () => void ed.showSettings().catch((e) => notify.fail(errText(e)));
    window.addEventListener(MARKET_EVENT, show);
    window.addEventListener(SETTINGS_EVENT, settingsPage);
    return () => {
      window.removeEventListener(MARKET_EVENT, show);
      window.removeEventListener(SETTINGS_EVENT, settingsPage);
    };
  }, [ed]);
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
  const [editorMenu, setEditorMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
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
  // the terminal pane of workspace 1's start layout, in a folder opened for the first time
  const startTerm = useRef(0);
  const [layout, setLayout] = useState<Layout>(() => {
    const start = settings().workspaceLayouts[0];
    if (session || (start !== "terminal-below" && start !== "terminal-right")) {
      return session?.layout ?? { pane: 1 };
    }
    startTerm.current = 2;
    return split({ pane: 1 }, 1, start === "terminal-below" ? "col" : "row", 2);
  });
  // which workspace that layout is, and the hidden ones
  const [spaces, setSpaces] = useState<Omit<Desk, "layout">>(() => ({ n: session?.space ?? 1, rest: session?.rest ?? {} }));
  const [gap, setGap] = useState(() => settings().paneGap);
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
  const quitRef = useRef<(force: boolean, keepSwaps?: boolean) => Promise<unknown>>(() => Promise.resolve());
  const lastCloseAttempt = useRef<number>(0);
  const splitFrom = useRef(new Map<number, number>()); // new pane → the pane it was split from
  // highest pane id handed out: an id is never used twice
  const topPane = useRef(0);
  const openNext = useRef(new Map<number, string>()); // new panes → the file they show once mounted (open to the side)
  const moveTermNext = useRef(new Map<number, { fromId: number; title?: string }>());
  const previewNext = useRef(new Set<number>()); // new panes that turn into a Markdown preview once mounted
  // new panes that show a Live Preview
  const liveNext = useRef(new Map<number, { path: string; from: number }>());
  const autoShare = useRef(new Map<number, number>()); // the height share last set for a preview pane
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
  const [first] = useState(() => session?.active ?? 1); // the pane a file to open at start goes to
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
  // The start page's keys question: answered (settings.json says so) or put off until the next start (see startPage.ts).
  const [keysAsked, setKeysAsked] = useState(() => !needsOnboarding(settings()));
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
  const spc = useRef(spaces);
  spc.current = spaces;
  const desk = (): Desk => ({ ...spc.current, layout: lay.current });
  const commit = (d: Desk, active: number) => {
    lay.current = d.layout;
    spc.current = { n: d.n, rest: d.rest };
    ed.setAway(
      Object.values(d.rest).flatMap((s) => panes(s.layout)),
      active,
    );
    // flushed: a pane cannot take the focus while it is still hidden
    flushSync(() => {
      setLayout(d.layout);
      setSpaces(spc.current);
    });
  };
  const nextPane = () => (topPane.current = Math.max(topPane.current, ...allPanes(desk())) + 1);
  // Where a pane goes when nobody said: settings.json "newPane".
  const newDir = (from = ed.active, of = lay.current): "row" | "col" => {
    const way = settings().newPane;
    const r = way === "auto" ? rects(of).get(from) : undefined;
    const box = panesEl.current;
    return way === "down" || (r && box && r.h * box.clientHeight > r.w * box.clientWidth) ? "col" : "row";
  };
  // The pane the split commands act on; from the panel the one used last.
  const splitTarget = () => (ed.active === PANEL ? lastSplit.current : ed.active);
  // A workspace that does not exist yet starts as settings.json "workspaceLayouts" says.
  const freshLayout = (n: number): Layout => {
    const first = nextPane();
    const start = settings().workspaceLayouts[n - 1];
    if (start !== "terminal-below" && start !== "terminal-right") {
      return { pane: first };
    }
    const second = (topPane.current = first + 1);
    termFor.current.set(second, { ws: ws.id });
    return split({ pane: first }, first, start === "terminal-below" ? "col" : "row", second);
  };
  const enter = (to: number, leaving: number, drop: boolean) => {
    const d = desk();
    const { desk: next, active } = switchTo(d, to, leaving, drop, d.rest[to] ? d.layout : freshLayout(to));
    const fromPanel = ed.active === PANEL;
    lastSplit.current = active;
    commit(next, active); // mounts a new workspace's panes; a shell among them takes the focus, taken back below
    if (!fromPanel) {
      ed.focus(active);
    }
  };
  // A workspace left with nothing in it goes away.
  const blank = () => {
    const ids = panes(lay.current);
    return ids.length === 1 && ed.isEmpty(ids[0]) && !ed.tabPaths(ids[0]).length;
  };
  const goSpace = (to: number) => {
    if (to !== spc.current.n && to >= 1 && to <= MAX_SPACES) {
      enter(to, splitTarget(), blank());
    }
  };
  const moveToSpace = (to: number) => {
    const id = splitTarget();
    const from = spc.current.n;
    if (to === from || to < 1 || to > MAX_SPACES) {
      return;
    }
    const target = spc.current.rest[to];
    // a lone blank pane has nothing to move
    if (blank()) {
      return;
    }
    const { desk: next, active } = movePane(desk(), id, to, target ? newDir(target.active, target.layout) : "row");
    lastSplit.current = active;
    commit(next, active);
    ed.focus(active);
    notify.say(`Pane moved to workspace ${to}`);
  };
  useEffect(() => {
    ed.onReveal = (id) => {
      const n = spaceOf(desk(), id);
      if (n !== undefined) {
        goSpace(n);
      }
    };
  });

  const restoring = useRef(0); // panes still opening their session file: saving now would forget it
  const saveNow = () => {
    if (restoring.current) {
      return;
    }
    const snap = ed.snapshot();
    // A pane that only held a preview is left out, in hidden workspaces too: restored, it would be a low second copy of the code.
    const withoutPreviews = (tree: Layout) => {
      let layout = tree;
      for (const id of panes(tree)) {
        const tabs = ed.tabPaths(id);
        if (ed.currentTab(id)?.startsWith(COMPONENT) && tabs.every((t) => t.startsWith(COMPONENT))) {
          const rest = close(layout, id);
          // the only pane stays, with its source file
          if (rest) {
            layout = rest;
            delete snap.panes[id];
            delete snap.tabs[id];
          }
        }
      }
      return layout;
    };
    const layout = withoutPreviews(lay.current);
    ed.cursors = mergeCursors(ed.cursors, snap.cursors);
    ed.bps = mergeBreakpoints(ed.bps, snap.breakpoints);
    const kept = { cursors: ed.cursors, breakpoints: ed.bps };
    const { n } = spc.current;
    const rest = Object.fromEntries(
      Object.entries(spc.current.rest).map(([k, v]) => [k, { ...v, layout: withoutPreviews(v.layout) }]),
    );
    const desks = { layout, ...(n !== 1 && { space: n }), ...(Object.keys(rest).length && { rest }) };
    const active = panes(layout).includes(snap.active) ? snap.active : lastSplit.current;
    saveSession(ws.root, { ...snap, ...kept, ...desks, active, previews: [...previews.current] });
  };
  // Split, file, tab or cursor changed: save at most every 500 ms. Not a debounce: steady status updates
  // (a build writing files) would push it back forever. Leaving the folder saves at once.
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scheduleSave = () => {
    saveTimer.current ??= setTimeout(() => {
      saveTimer.current = undefined;
      saveNow();
    }, 500);
  };
  // The status lives in its own store, so a cursor move or a file switch schedules the save from there.
  useEffect(() => {
    scheduleSave();
    return subscribeStatus(scheduleSave);
  }, [layout, spaces]);
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      saveNow();
      ed.dropHidden();
      ed.dispose();
    },
    [ed],
  );

  // A pane from the session gets its tabs and file back, once. A file that is gone by now is skipped.
  // Panes split off later aren't the session's: restoring them would pull the focus back to session.active.
  const unrestored = useRef(new Set(session ? allPanes({ ...spaces, layout }) : []));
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
        // a marketplace or settings tab restored beside the code must not take the focus when its page arrives
        await ed.open(path, id, false, !isPage(path)).catch(() => {});
        const b = ed.buffers.get(path);
        if (b && !b.mtime && !b.state.doc.length) {
          await ed.moved(path, null);
        }
        if (session.previews.includes(id)) {
          ed.focus(id); // a hidden workspace's pane stays unfocused
          const clean = previewPath(path); // a saved HTML preview already carries preview://; do not add it twice
          if (clean.endsWith(".svg")) {
            ed.showViewer(id, clean, false);
          } else if (/\.html?$/i.test(clean)) {
            ed.showViewer(id, PREVIEW + clean, false);
          } else if (b && !ed.isReading(id)) {
            ed.toggleReading(id);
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

  // Hot exit (M49): leaving the folder writes unsaved text to its swaps, offered back when the folder opens again.
  // Returns what still keeps the user here: text no swap holds (a file outside the folder), or all of it if a write fails.
  const unbacked = async () => {
    const d: { path: string }[] = await ed.buffers.backUp().catch(() => ed.buffers.dirty());
    return ed.anyUnnamedText() ? [...d, { path: "[No Name]" }] : d;
  };

  // What stops a close of the window. Not a folder switch: the Settings draft stays through it.
  const unsaved = async () => [...(await unbacked()), ...(settingsDraft.dirty ? [{ path: "Settings" }] : [])];

  // "Discard & Close" for text no swap holds. [No Name] alone must not take the other files' swaps with it.
  const discard = (d: { path: string }[]) =>
    void quitRef.current(
      true,
      d.every((b) => b.path === "[No Name]" || b.path === "Settings"),
    );

  // Another folder in this window (null: the folder dialog).
  const switchProject = async (root: string | null) => {
    // No typing between the backup and the new folder. Not a second look afterwards: the window already belongs to the
    // new folder once it is open, so giving up then would leave a window that no close request reaches.
    const el = document.querySelector<HTMLElement>(`.workbench[data-ws="${ws.id}"]`);
    const focused = document.activeElement as HTMLElement | null;
    el?.toggleAttribute("inert", true);
    try {
      const d = await unbacked();
      if (d.length) {
        // [No Name] has no name to save it under
        const todo = d[0].path === "[No Name]" ? "clear it first" : "save first (:w)";
        return fail(`No write since last change for "${d[0].path}": ${todo}`);
      }
      await onSwitch(root);
    } finally {
      // still here: cancelled or failed
      if (el?.isConnected) {
        el.removeAttribute("inert");
        focused?.focus();
      }
    }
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
  // the agent's commands open terminal splits; termSplit exists only inside the setup effect below
  const termLauncherRef = useRef<TermLauncher | null>(null);
  const agent = useMemo(
    () =>
      new AgentSession(
        ws.root,
        { changed: () => {} },
        (command) => agentStream(ws.id, command, settings().agent.auth),
        () => settings().agent.command,
        async (p) => (await files.readText(p)).content,
        setAgentStatus,
        (t, error) => (error ? fail(t) : sayRef.current(t)),
        {
          terminal: { open: (command, title, o) => termLauncherRef.current!.open(command, title, o) },
          shell: {
            snapshot: () => files.gitSnapshot(),
            changedSince: (snap) => files.gitChangedSince(snap),
            restore: (snap, path) => files.gitRestoreFile(snap, path),
            // the file against its text from before the turn; a deleted file shows that old text, read-only
            open: async (c) => {
              if (c.status === "D") {
                return void (await ed.open(`rev://${c.snap}/${c.path}`));
              }
              if ((await ed.open(c.path)) === null) {
                return;
              }
              const old = c.status === "M" ? await files.gitFileAt(c.path, c.snap).catch(() => null) : null;
              if (old?.tracked) {
                ed.diffWith(Text.of(old.text.replace(/\r\n/g, "\n").split("\n")));
              }
            },
          },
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
    // A preview grows with its component, from a quarter up to three quarters. A size dragged by hand stays.
    ed.onPreviewHeight = (id, px) => {
      const now = columnShare(lay.current, id);
      const tall = document.querySelector<HTMLElement>(`[data-pane="${id}"]`)?.offsetHeight;
      const set = autoShare.current.get(id);
      if (!now || !tall || (set !== undefined && Math.abs(now.share - set) > 0.005)) {
        return;
      }
      // the neighbor above keeps at least a quarter of what the two have
      const want = Math.min(0.75 * now.pair, Math.max(0.25 * now.pair, (px / tall) * now.share));
      autoShare.current.set(id, want);
      if (Math.abs(want - now.share) > 0.005) {
        lay.current = resize(lay.current, id, "col", want - now.share);
        // rendered at once: the next message measures this pane again
        flushSync(() => setLayout(lay.current));
      }
    };
    ed.onLivePreview = (file) => void run("view.livePreview", file);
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
    // inside the executor: an unknown id throws at once, and a key may still be bound to a removed plugin
    new Promise((done) => done(commands.run(id, arg))).then(() => {}).catch((e) => fail(errText(e)));

  useEffect(() => {
    // Closes the window (ADR-0014: one workspace per window); the app quits after the last one.
    const quit = async (force: boolean, keepSwaps = false) => {
      const d = force ? [] : await unsaved();
      if (!aliveRef.current) {
        return;
      }
      if (d.length) {
        return notify.fail(
          `Unsaved changes in "${d.map((b) => b.path).join('", "')}": click close again or :qa! to discard`,
          5500,
          {
            label: "Discard & Close",
            run: () => discard(d),
          },
        );
      }
      if (force && !keepSwaps) {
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
      // not for the window's last pane: quit() below asks, and its button keeps the other files' swaps
      if (!force && ed.hasUnnamedText(id) && allPanes(desk()).length > 1) {
        return fail("Unsaved text in [No Name] (add ! to discard)");
      }
      topPane.current = Math.max(topPane.current, ...allPanes(desk()));
      const home = spaceOf(desk(), id);
      if (home !== undefined && home !== spc.current.n) {
        if (force) {
          ed.killTerm(id);
        }
        return commit(closeAway(desk(), id), lastSplit.current);
      }
      const next = close(lay.current, id);
      if (!next) {
        // the workspace's last pane: the workspace goes, the window stays as long as there is another
        const other = numbers(desk()).find((n) => n !== spc.current.n);
        if (other === undefined) {
          return quit(force);
        }
        if (force) {
          ed.killTerm(id);
        }
        return enter(other, id, true);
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
    const splitPane = (dir: "row" | "col", term?: TermOptions, at?: number, before = false, share?: number) => {
      const asked = at ?? splitTarget();
      // the asked pane may sit in a workspace that was left meanwhile
      const from = panes(lay.current).includes(asked) ? asked : lastSplit.current;
      const nid = nextPane();
      if (term) {
        termFor.current.set(nid, term);
      } else {
        splitFrom.current.set(nid, from);
      }
      // lay.current is only updated by the next render; a second split in the same tick must build on this one
      lay.current = split(lay.current, from, dir, nid, before, share);
      setLayout(lay.current);
      return nid;
    };

    const openLive = (file: string) => {
      const path = COMPONENT + file;
      const from = ed.active === PANEL ? lastSplit.current : ed.active;
      // one preview pane: it is reused, whatever it showed before
      const shown = panes(lay.current).find((id) => ed.currentTab(id)?.startsWith(COMPONENT));
      if (shown !== undefined) {
        // mounted again, which asks for the server again: a crashed one comes back, a running one is reused
        ed.swapLive(shown, file);
        return ed.focus(from);
      }
      // low under the code: a component is small, the code keeps the full width
      const nid = splitPane("col", undefined, from, false, 0.25);
      // a size dragged while the server starts counts too
      autoShare.current.set(nid, columnShare(lay.current, nid)!.share);
      liveNext.current.set(nid, { path, from });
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

        // a pane with unnamed text keeps it: the shell lands beside it
        if (zone !== "center" || ed.hasUnnamedText(id)) {
          const newPane = splitPane(
            zone === "top" || zone === "bottom" ? "col" : "row",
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
      return allPanes(desk()).length > 1 ? void closePane(true, id) : ed.replace(id);
    };
    ed.onTabMenu = (at, path, id) => {
      const items: MenuItem[] = [{ label: "Close", icon: <X />, run: () => void ed.tabClose(path, id) }];
      if (path.startsWith("term://")) {
        items.push({
          label: "Move to bottom panel",
          icon: <PanelBottom />,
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
        // a Live Preview tab is named component://…: copy and reveal act on the component file itself
        const file = tabMenuFile(path);
        const closeOthers = async () => {
          await ed.open(path, id); // the kept tab is the shown one, so closing the others never moves the view
          for (const p of ed.tabPaths(id)) {
            if (p !== path && !p.startsWith("term://")) {
              await ed.tabClose(p, id);
            }
          }
        };
        // a page tab is not a file: copying its path or revealing it goes nowhere
        items.push(
          ...fileTabMenuItems(
            isPage(path)
              ? { closeOthers }
              : {
                  closeOthers,
                  copyPath: () => void backend.copy(file).then(() => say(`Copied "${file}"`)),
                  reveal: () => void files.reveal(file).catch((e) => fail(errText(e))),
                },
          ),
        );
      }
      setTabMenu({ ...at, items });
    };
    ed.onEditorMenu = (at, view) => {
      const { from, to } = view.state.selection.main;
      const selected = from !== to;
      const editable = !view.state.facet(EditorState.readOnly);
      setEditorMenu({
        ...at,
        items: editorMenuItems({
          selected,
          editable,
          hasLsp: hasLsp(view),
          cut: () => {
            const origin = clipboardOrigin(ed, view);
            if (!origin) {
              return;
            }
            void backend.copy(view.state.sliceDoc(origin.from, origin.to)).then(
              () => {
                if (clipboardOriginValid(ed, origin)) {
                  origin.view.dispatch({
                    changes: { from: origin.from, to: origin.to, insert: "" },
                    selection: { anchor: origin.from },
                  });
                }
              },
              (e) => fail(errText(e)),
            );
          },
          copy: () => void backend.copy(view.state.sliceDoc(from, to)).catch((e) => fail(errText(e))),
          paste: () => {
            const origin = clipboardOrigin(ed, view);
            if (!origin) {
              return;
            }
            const clipboard = navigator.clipboard;
            if (!clipboard?.readText) {
              return fail("Clipboard access is unavailable");
            }
            void clipboard
              .readText()
              .then((text) => {
                if (!clipboardOriginValid(ed, origin)) {
                  return;
                }
                const range = origin.view.state.selection.main;
                origin.view.dispatch({
                  changes: { from: range.from, to: range.to, insert: text },
                  selection: { anchor: range.from + text.length },
                });
              })
              .catch((e) => fail(errText(e)));
          },
          selectAll: () => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }),
          refactor: () => void run("lsp.codeAction"),
          rename: () => void run("lsp.rename"),
          definition: () => void run("lsp.definition"),
          references: () => void run("lsp.references"),
          callers: () => void run("lsp.incomingCalls"),
          callees: () => void run("lsp.outgoingCalls"),
          format: () => void run("lsp.format"),
        }),
      });
    };
    ed.onPaneClose = (id) => {
      ed.focus(id);
      void run("pane.close");
    };
    ed.onPlus = (at, id) => setPlus((p) => (p?.id === id ? null : { x: at.right, y: at.bottom, id }));
    // An empty editor pane (no file, no text) is taken over, otherwise the terminal splits off to the right.
    const termSplit = (cmd?: string, more?: Partial<TermOptions>) => {
      const target = ed.active === PANEL ? lastSplit.current : ed.active;
      const dir = cmd ? undefined : ed.termCwd(ed.active) || undefined; // a shell opens where the one in focus is (OSC 7)
      if (ed.isEmpty(target)) {
        return ed.replace(target, { ws: ws.id, cmd, dir, ...more });
      }
      splitPane(newDir(target), { ws: ws.id, cmd, dir, ...more });
    };

    installRef.current = (lang, cmd) => {
      say(`Installing the ${lang} server: ${cmd}`);
      termSplit(cmd, {
        // the home folder, not the project: `dotnet tool install` reads a nuget.config and rustup a
        // rust-toolchain.toml from the current folder, and a cloned repo must not steer what gets installed
        ws: "",
        onExit: () => {},
        // the terminal prints its output at exit, whatever the exit code: the server decides if it worked
        onOutput: () => {
          // if it is still missing, the warning with its button comes back
          lspToldRef.current.delete(lang);
          setLspMissing((m) => {
            const next = new Set(m);
            next.delete(lang);
            return next;
          });
          if (retryServer(ws.id, lang)) {
            say(`Looking for the ${lang} server again`);
          }
        },
      });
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

    // The agent's commands: each in a split titled "Agent: …" that stays after the command ended.
    termLauncherRef.current = {
      open(command, title, { cwd, env }) {
        let handle: TermHandle | undefined;
        let done: (code: number) => void = () => {};
        const exit = new Promise<number>((resolve) => (done = resolve));
        // the pane may close before the command ended; an exit code that did come has been delivered by then
        const gone = (h: TermHandle) =>
          h.ready.then(
            () => h.ws.addEventListener("close", () => setTimeout(() => done(-1), 500)),
            () => done(-1),
          );
        termSplit(command, {
          title,
          dir: cwd,
          env,
          onOpen: (h) => {
            handle = h;
            void gone(h);
          },
          onExitCode: (code) => done(code),
          onExit: () => done(-1), // keep the pane and its output
        });
        // closing the stream ends the shell's process group; the split keeps what it printed
        const end = () =>
          handle?.ready.then(
            () => handle?.ws.close(),
            () => {},
          );
        return { text: () => handle?.text() ?? "", exit, kill: end, release: end };
      },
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
    const closeMergeSides = async (path: string) => {
      for (const p of [`stage://2/${path}`, `stage://3/${path}`]) {
        const id = ed.findPaneWithPath(p);
        if (id !== null && panes(lay.current).includes(id) && panes(lay.current).length > 1) {
          await closeSide(id, p);
        }
      }
    };
    const closeSides = async (path: string) => {
      for (const p of [`head://${path}`, `idx://${path}`, `stage://2/${path}`, `stage://3/${path}`]) {
        const id = ed.findPaneWithPath(p);
        if (id !== null && panes(lay.current).includes(id) && panes(lay.current).length > 1) {
          await closeSide(id, p);
        }
      }
    };
    ed.onMergeResolved = closeMergeSides;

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
      if (ed.active <= 0 || ed.hasUnnamedText()) {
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
        selectInitial: "basename",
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
      info: (text) => notify.info(text),
      fail,
      setPicker,
      prompt,
      closePane,
      showFileCard: () => setCard(true),
      task: (t, o) => runTask(t, false, o?.onText, o?.replay, o?.problemBase),
      tasks: () => loadTasks(),
    };
    const q = quickfixTools(c);

    // M52: a task runs in a split that stays open when it ends; file:line lines it printed go to the quickfix list.
    const lastTask: { current: (() => void) | null } = { current: null };
    const loadTasks = () =>
      projectTasks(
        () => files.list(""),
        async (n) => (await files.readText(n)).content,
        settings().tasks,
        settings().packageManager,
      );
    // expand is off for generated commands, whose quoted file names may contain ${line} themselves
    const runTask = (
      { name, cmd: raw }: ProjectTask,
      expand = true,
      onText?: (text: string, done: boolean) => void,
      replay?: () => void,
      problemBase: ProblemBase = {},
    ) => {
      lastTask.current = replay ?? (() => runTask({ name, cmd: raw }, expand, onText)); // unexpanded, so <Space>rl uses the file that is active then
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
      const start = (cmd: string) => {
        say(`Task "${name}": ${cmd}`);
        let hadLiveProblems = false;
        termSplit(cmd, {
          onExit: () => {}, // keep the pane and its output
          onLiveOutput(text) {
            onText?.(text, false);
            const locs = parseWatcherProblems(text, ws.root, problemBase);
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
            const locs = parseWatcherProblems(text, ws.root, problemBase);
            if (locs.length) {
              q.set(`Task "${name}"`, locs, false, false);
            } else if (!hadLiveProblems) {
              say(`Task "${name}" ended, no file:line in its output`);
            }
          },
        });
      };
      // The task reads the files from disk: unsaved text would build the old state, so everything is written first.
      const command = cmd;
      if (!settings().saveBeforeRun || !ed.buffers.dirty().length) {
        return start(command);
      }
      void ed.buffers.saveDirty().then(
        () => {
          ed.emit();
          start(command);
        },
        (e) => fail(`Task "${name}" not started: ${errText(e)}`),
      );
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
      ...appCommands(c, { quit, saveNow, openDocs, setShowUpdateDialog, setShowWhatsNew, setZen }),
      ...previewCommands(c, { buildDoc, splitPane, previews, previewNext, openLive }),
      ...folderCommands(c, { switchProject }),
      ...containerCommands(c),
      ...paneCommands(c, { lay, lastSplit, setLayout, splitPane, move, grow, openNext, newDir, goSpace, moveToSpace }),
      ...termCommands(c, {
        setDock,
        floatTerm,
        floatHandle,
        lastSplit,
        setPanel,
        setMax,
        togglePanel,
        toggleFloatTerm,
        toggleMax,
        termTab,
        termSplit,
      }),
      ...sidebarCommands(c, {
        peekRef,
        sidebarOn,
        graphLinesRef,
        pinSidebar,
        showDrawer,
        setSideTab,
        setGitHistory,
        setGraphLines,
      }),
      ...taskCommands(c, { loadTasks, runTask, lastTask }),
      ...paletteCommands(c, { commands, bindingsRef, loadTasks, runTask }),
      ...uiPluginCommands(c),
    );
    publishCommands(commands.list());

    // Plugins arrive after the built-in commands; keymap.json is read once they are there.
    let offPlugins = () => {};
    let gone = false;
    let asked = 0;
    const registerPlugins = (manifests: PluginManifests) => {
      offPlugins();
      offPlugins = commands.register(...pluginCommands(c, manifests));
      publishCommands(commands.list());
    };
    // The names first: they are quick. The manifests run every plugin once, so keymap.json does not wait for them; it is
    // read again when they bring commands of their own.
    const loadPlugins = () => {
      const mine = ++asked;
      const current = () => !gone && mine === asked;
      return backend.plugins().then(
        (names) => {
          if (!current()) {
            return;
          }
          registerPlugins(Object.fromEntries(names.map((n) => [n, { commands: null }])));
          void backend.pluginManifests().then(
            (manifests) => {
              if (current() && Object.values(manifests).some((m) => m?.commands?.length)) {
                registerPlugins(manifests);
                void loadKeymap();
              }
            },
            (e) => fail(errText(e)),
          );
        },
        (e) => fail(errText(e)),
      );
    };
    const pluginsReady = loadPlugins();

    const ui = uiPlugins(uiPluginHost(c, commands, () => publishCommands(commands.list())));
    let uiSeq = 0;
    const loadUIPlugins = () => {
      const n = ++uiSeq;
      return backend.uiPlugins().then(
        (list) => void (gone || n !== uiSeq || ui.set(list)),
        (e) => {
          if (!gone && n === uiSeq) {
            // Fail closed: stop running plugins if the grant list cannot be re-read.
            ui.set([]);
          }
          fail(errText(e));
        },
      );
    };
    void loadUIPlugins();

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
              // a binding to a removed plugin must not throw the whole keymap away
              user = parseUserKeymap(text, (id) => commands.has(id) || isPluginCommand(id));
            }
            notify.dismissKey("keymap.json");
          } catch (e) {
            fail(errText(e), true, "keymap.json");
          }
          const all = withLeader(mergeKeymap(baseKeymap(settings().keymapPreset), user), user);
          const normal = all.filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(all);
        },
        (e) => {
          fail(errText(e), true, "keymap.json");
          const base = baseKeymap(settings().keymapPreset);
          const normal = base.filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(withLeader(base));
        },
      );
    void pluginsReady.then(() => {
      if (!gone) {
        void loadKeymap();
      }
    });
    const syncCopilot = () => {
      const { ghost } = settings();
      if (ghost.enabled && ghost.provider === "copilot") {
        void copilot.check(ws.id, ws.root).catch(() => {});
      }
    };
    syncCopilot();
    window.addEventListener("focus", syncCopilot);

    // the keymapPreset is part of the keymap: a saved settings.json that changes it builds the keymap again
    let preset = settings().keymapPreset;
    const offConfig = backend.onConfigChanged(async (file) => {
      if (file === "languages" || file === "themes" || file === "icons") {
        return; // App keeps the pack lists, onPacksChanged above follows the languages
      }
      if (file === "ui") {
        return void loadUIPlugins();
      }
      if (file === "plugins") {
        return void loadPlugins();
      }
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
      setGap(settings().paneGap);
      setGitHistory(settings().gitHistory);
      setKeysAsked((asked) => asked || !needsOnboarding(settings()));
      if (settings().keymapPreset !== preset) {
        preset = settings().keymapPreset;
        void loadKeymap();
      }
      ed.settingsChanged();
      syncCopilot();
    });
    return () => {
      off();
      gone = true;
      offPlugins();
      ui.stop();
      offConfig();
      window.removeEventListener("focus", syncCopilot);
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

  // A click on a part of the editor's breadcrumb path puts the tree cursor on that folder or file.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<RevealDetail>).detail;
      if (d && (!d.ws || d.ws === ws.id)) {
        // The Files tab and sidebar have to be on screen before the tree can reveal a row.
        flushSync(() => {
          if (sideTabRef.current !== "files") {
            setSideTab("files");
          }
          if (!sidebarOn.current) {
            setPeek(true);
            sidebarOn.current = true;
          }
        });
        void tree.current?.reveal(d.path);
      }
    };
    document.addEventListener(REVEAL_EVENT, on);
    return () => document.removeEventListener(REVEAL_EVENT, on);
  }, [ws.id]);

  // Native application menu bar items (app/menu.go) send command IDs to the focused editor window.
  useEffect(
    () =>
      listenMenuCommands(
        window,
        (id) => commands.run(id),
        (err) => fail(errText(err)),
      ),
    [commands],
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

  // "autoSave": the delay mode looks once a second, the blur mode when the window loses the focus. A failure says so once.
  useEffect(() => {
    let failed = "";
    const run = (mode: "delay" | "blur") => {
      if (settings().autoSave !== mode || reconnectManager.isWriteLocked()) {
        return;
      }
      const agent = new Set(ed.agentPending);
      void ed.buffers
        .autoSave((p) => agent.has(p), mode === "delay")
        .then(
          (saved) => {
            failed = "";
            if (saved) {
              ed.emit();
            }
          },
          (e) => {
            // other files may have been written before this one failed
            ed.emit();
            if (errText(e) !== failed) {
              fail(`Auto save: ${(failed = errText(e))}`);
            }
          },
        );
    };
    const t = setInterval(() => run("delay"), 1000);
    const blur = () => run("blur");
    window.addEventListener("blur", blur);
    return () => {
      clearInterval(t);
      window.removeEventListener("blur", blur);
    };
  }, [ed]);

  // Swaps a previous run left: one question per file whose text differs from disk. Esc keeps it for next time.
  // Not while the first-start page covers the window: the picker would fight it for the focus.
  useEffect(() => {
    if (!keysAsked) {
      return;
    }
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
            await files.swapDiscard(s.path, s.text);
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
              void (
                i === 0
                  ? // writing the same text makes this window the swap's owner, so :w can remove it
                    files.swapWrite(s.path, s.text).then(() => restoreSwap(ed, s.path, s.text))
                  : files.swapDiscard(s.path, s.text)
              ).catch((e) => fail(errText(e))),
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
  }, [ed, keysAsked]);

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
  useEffect(() => backend.onMarkdownDropped(ws.id, (paths) => void ed.dropImages(paths)), [ed, ws.id]);

  // The window's close button: like :qa, unsaved text goes to its swaps; only text no swap holds stops it.
  useEffect(
    () =>
      backend.onCloseRequest(ws.id, () => {
        // A remote or container window asks for any unsaved text, without a server call (the tunnel may be dead). Its
        // second close within 4 seconds goes through in the local app and keeps the swaps.
        if (isRemoteMode()) {
          const dirty: { path: string }[] = ed.buffers.dirty();
          const d = ed.anyUnnamedText() ? [...dirty, { path: "[No Name]" }] : dirty;
          if (!d.length) {
            saveNow();
            return void backend.closeWindow();
          }
          // text typed since the last timer run gets its swap too; [No Name] has none
          void ed.buffers.backUp().catch(() => {});
          return notify.fail(`Unsaved changes in "${d[0].path}": click close again to close anyway`, 4000, {
            label: "Discard & Close",
            run: () => discard(d),
          });
        }
        const now = Date.now();
        void unsaved().then((d) => {
          if (!aliveRef.current) {
            return;
          }
          if (!d.length) {
            saveNow();
            return void backend.closeWindow();
          }
          // Double close attempt within 4 seconds forces close!
          if (now - lastCloseAttempt.current < 4000) {
            return discard(d);
          }
          lastCloseAttempt.current = now;

          notify.fail(`Unsaved changes in "${d.map((b) => b.path).join('", "')}": click close again or :qa! to discard`, 5500, {
            label: "Discard & Close",
            run: () => discard(d),
          });
        });
      }),
    [ed],
  );

  const cdbToldRef = useRef(false);
  const lspToldRef = useRef<Set<string>>(new Set());
  // set where termSplit is in reach: runs a server's install command in a terminal, then connects the server again
  const installRef = useRef<(lang: string, cmd: string) => void>(() => {});
  // The toast outlives this window (a folder switch mounts a new Workbench): its button must not reach a dead editor.
  const aliveRef = useRef(true);
  useEffect(() => {
    // set again on mount: StrictMode runs setup, cleanup, setup
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      installRef.current = () => {};
    };
  }, []);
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
            warnMissing(
              notify,
              s,
              installHint(s.lang),
              installCommand(s.lang),
              backend.hasTool,
              (lang, cmd) => installRef.current(lang, cmd),
              () => aliveRef.current,
            );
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
    if (pane !== PANEL) {
      setMax(false);
    }
  }, [pane]);

  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  // Global chords everywhere; "normal" bindings in the tree and terminal normal mode; "terminal" ones in terminal mode.
  // Inside the editor, codemirror-vim runs the normal-mode bindings (and primes this Sequencer for prefixes).
  useEffect(() => {
    if (!bindings || picker || showDocs || !keysAsked) {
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
      if (nativeActivation(t, k) || viewerOwnsKey(t, k)) {
        s.reset();
        shadow.reset();
        return;
      }
      // a field of a page tab (Settings, Marketplace) still lets the chord that closes the tab through
      const closesPage = !!t?.closest?.(".settings-page, .mk") && normal.some((b) => b.command === "tab.close" && b.keys === k);
      if (isEditable && !closesPage) {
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
    const stopFocus = resetOnFocus([s, shadow], window);
    window.addEventListener("keydown", onKey, true);
    return () => {
      stopFocus();
      s.reset();
      shadow.reset();
      seq.current = null;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [bindings, picker, showDocs, keysAsked]);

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
  // Every workspace's panes stay mounted, so terminals and scroll positions live on; only the current one's show.
  // In the workspaces' order, so a switch never moves a pane in the DOM.
  const mounted = numbers({ ...spaces, layout }).flatMap((n) => {
    const hidden = n !== spaces.n;
    const tree = hidden ? spaces.rest[n].layout : layout;
    // a hidden pane keeps the header it had when shown (none when alone or on the top edge), so its shell is not resized
    return [...rects(tree)].map(([id, r]) => ({ id, r, hidden, bare: "pane" in tree || r.y === 0 }));
  });
  const peekPane = pane > 0 ? pane : lastSplit.current;
  const paneStyle = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `calc(${r.x * 100}% + ${r.x > 0 ? gap : 0}px)`,
    top: `calc(${r.y * 100}% + ${r.y > 0 ? gap : 0}px)`,
    width: `calc(${r.w * 100}% - ${r.x > 0 ? gap : 0}px)`,
    height: `calc(${r.h * 100}% - ${r.y > 0 ? gap : 0}px)`,
  });
  const tip = (text: string, id: string) => {
    const keys = bindings.find((b) => b.command === id)?.keys;
    return keys ? `${text} (${keys})` : text;
  };
  const go = (id: string, arg?: string) => () => run(id, arg);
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
  return (
    <div
      className={`workbench${max && panel === "shown" ? " max" : ` dock-${dock}`}${sidebar ? ` sidebar-${side}` : " nosidebar"}${agentOpen ? " with-agent" : ""}${zen ? " zen" : ""}${editorMenu ? " editor-menu-open" : ""}${panes(layout).length === 1 ? " single-pane" : ""}`}
      style={{ "--sidebar-w": `${sidebarW}px` } as React.CSSProperties}
      data-ws={ws.id}
    >
      {/* The top line: which project, which files. No bar of its own, it stands on the code's ground. */}
      <header className={peekShown ? "titlebar peeking" : "titlebar"} onDoubleClick={onTitlebarDoubleClick}>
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
        <WindowControls />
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
            activePath={path}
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
        <div className="panes" ref={panesEl} onFocusCapture={leaveDrawer} style={gap ? { background: "var(--bg-3)" } : undefined}>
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
          {mounted.map(({ id, r, hidden, bare }) => (
            <Pane
              key={id}
              id={id}
              active={id === pane && !hidden}
              away={hidden ? (bare ? "bare" : "named") : undefined}
              covered={peekShown !== null && id === peekPane}
              style={hidden ? { ...paneStyle(r), visibility: "hidden" } : paneStyle(r)}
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

                if (id === startTerm.current) {
                  termFor.current.set(id, { ws: ws.id });
                }
                const from = splitFrom.current.get(id);
                const cmd = unrestored.current.has(id) ? session?.terms[id] : undefined; // a terminal from the session
                ed.attach(
                  id,
                  el,
                  from,
                  termFor.current.get(id) ?? (cmd === undefined ? undefined : { ws: ws.id, cmd: cmd || undefined }),
                  id !== startTerm.current, // the start layout's shell leaves the focus where a new window has it
                );
                splitFrom.current.delete(id);
                termFor.current.delete(id);
                if (id === startTerm.current) {
                  startTerm.current = 0;
                }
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
                const live = liveNext.current.get(id);
                if (live) {
                  liveNext.current.delete(id);
                  ed.swapLive(id, live.path.slice(COMPONENT.length), true);
                  ed.focus(live.from);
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
                if (id === first && initial) {
                  ready = restore(id)
                    .then(() => ed.open(initial, first))
                    .catch(() => {});
                } else if (session) {
                  ready = restore(id);
                } else if (id === 1) {
                  tree.current?.focus();
                } // no file open yet, so start in the tree
                // `ayaz file` started this window: its file opens on top of the restored session.
                if (id === first) {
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
          {panes(layout).length === 1 && (
            <WhenBlank>
              <WelcomePage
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
            </WhenBlank>
          )}
          {peek && sideTab === "files" && peekFile && peekFile !== path && rs.has(peekPane) && (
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
      </div>
      {agentOpen && (
        <AgentLooking>
          {(looking, selected) => (
            <AgentLive agent={agent}>
              {() => (
                <AgentPanel
                  entries={agent.entries}
                  status={agentStatus}
                  agent={agentName(settings().agent.command)}
                  ws={ws.root}
                  options={agent.options}
                  usage={agent.usage}
                  onSet={(id, v) => void agent.setOption(id, v)}
                  onOption={(id) => run("agent.option", id)}
                  looking={looking}
                  input={agentInput}
                  onAsk={(t, imgs, list) => {
                    agent.attachImages(imgs);
                    agent.attachFiles(list);
                    return run("agent.ask", t || (imgs.length ? "See the image" : (list[0]?.name ?? "See the attached file")));
                  }}
                  canImage={agent.takesImages}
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
                  selected={selected}
                  changed={agent.changed}
                  shellChanged={agent.shellChanges}
                  onShellOpen={(p) => agent.shellShow(p)}
                  onShellKeep={(p) => agent.shellKeep(p)}
                  onShellUndo={(p) => void agent.shellUndo(p)}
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
            </AgentLive>
          )}
        </AgentLooking>
      )}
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
            active={pane === PANEL}
            style={{ inset: "var(--head) 0 0 0" }}
            edge={{ left: false, top: false }}
            mount={(el) => {
              ed.attach(PANEL, el, undefined, { ws: ws.id });
              return () => ed.detach(PANEL);
            }}
          />
        </div>
      )}
      <Statusline
        space={spaces.n}
        spaces={numbers({ ...spaces, layout })}
        bindings={bindings}
        run={run}
        ed={ed}
        branch={branch}
        changes={changes}
        upstream={upstream}
        debug={debug}
        agentStatus={agentStatus}
        copying={copying}
        updateState={updateState}
        updateInfo={updateInfo}
        updateProgress={updateProgress}
        diag={diag}
        lspMissing={lspMissing}
        card={card}
        onChanges={() => {
          setChangesRequest((n) => n + 1);
          run("git.status");
        }}
        onUpdate={() => setShowUpdateDialog(true)}
      />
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
      {editorMenu && (
        <ContextMenu
          at={editorMenu}
          items={editorMenu.items}
          onClose={() => {
            setEditorMenu(null);
          }}
        />
      )}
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
      {!keysAsked && (
        <OnboardingPage
          finish={async (choice, start) => {
            try {
              await finishSetup(choice, start);
              setKeysAsked(true);
              ed.setVim(choice.vim);
            } catch (e) {
              fail(errText(e));
            }
          }}
          later={() => {
            postponeOnboarding();
            setKeysAsked(true);
          }}
          restoreFocus={() => {
            // a picker opened meanwhile (the swap question) keeps the keys
            if (!document.activeElement?.closest(".picker")) {
              if (ed.current()) {
                ed.focus(ed.active);
              } else {
                tree.current?.focus();
              }
            }
          }}
        />
      )}
      <CopilotDialog onFail={fail} />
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

import { mdLinks } from "../editor/mdrender";
import { setDropHandler } from "./dnd";
import { AyazLogo } from "./AyazLogo";
import { StartHub } from "./StartHub";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ellipsis, FilePlus, FolderPlus, GitCommitHorizontal, ListChevronsDownUp } from "lucide-react";
import { flushSync } from "react-dom";
import { EditorView } from "@codemirror/view";
import { backend, type FileStatus, type Info, type OpenEvent } from "../core/backend";
import { Commands } from "../core/commands";
import { defaultKeymap, keyName, keysFor, mergeKeymap, parseUserKeymap, Sequencer, type Binding } from "../core/keymap";
import { diff, lf } from "../core/buffers";
import { PREVIEW } from "../core/viewers";
import { expandTask, parseWatcherProblems, shellLine } from "../core/tasks";
import { docBuild, type DocBuild } from "../core/docBuild";
import { Quickfix } from "../core/quickfix";
import { setLspMessages, installHint } from "../editor/lsp";
import { diagnosticsFor } from "../editor/diagnostics";
import { projectTasks, type ProjectTask } from "../core/projectTasks";
import { installMarkJump, installPaletteKey, installVim, isEx } from "../editor/vim/setup";
import { openTerminal, type TermHandle, type TermOptions } from "../terminal/terminal";
import { Editors, PANEL, type Status } from "./editors";
import { borders, close, equalize, neighbor, panes, rects, resize, setBorder, split, type Dir, type Layout } from "./layout";
import { isVim, loadSettings, settings, settingsError } from "../core/settings";
import { loadSnippets, snippetsError } from "../core/snippets";
import { Picker, type Item, type PickerSource } from "./Picker";
import { Tree, type TreeHandle } from "./Tree";
import { GitChanges } from "./GitChanges";
import { gitMarks, single } from "./gitstatus";
import { loadSession, mergeBreakpoints, mergeCursors, saveSession, type Session } from "./session";
import { extOf, serverFor } from "../lang/registry";
import { commandIcon, folderIcon } from "../theme/icons";
import { bang, errText, inTree, LIMIT, type Ctx } from "./commands/context";
import { fileCommands } from "./commands/file";
import { findCommands } from "./commands/find";
import { debugCommands } from "./commands/debug";
import { dapStream } from "../debug/transport";
import { Debugger, type DebugStatus } from "./debugger";
import { gitCommands } from "./commands/git";
import { lspCommands } from "./commands/lsp";
import { quickfixTools } from "./commands/quickfix";
import { restoreTabs, viewCommands } from "./commands/view";
import { harpoonCommands } from "./commands/harpoon";
import { testCommands } from "./commands/tests";
import { recentFolders } from "./folders";
import { updaterStore, type UpdateProgress, type UpdateState } from "../core/updater";
import { UpdateDialog } from "./UpdateDialog";
import { applyDiagText } from "./diagText";
import { recentCommands, rememberCommand } from "./recentCommands";
import { forget, remember } from "./resume";
import { startDrag } from "./dnd";
import { notify } from "../core/notifications";
import { Notifications } from "./Notifications";
import { Cmdline } from "./Cmdline";
import { WhatsNewDialog } from "./WhatsNewDialog";
import { DocsHub } from "./DocsHub";
import { DOC_ITEMS, findDoc } from "../docs/docsData";
import { Handle, Hints, Pane } from "./parts";
import { ContextMenu, IconButton, Seg, type MenuItem } from "../ui/ui";
import "./shell.css";

const STEP = 0.05; // <C-w>+/-/</>: share of the parent split (or of the window for the panel)

const clampPanel = (h: number) => Math.min(0.9, Math.max(0.1, h));
const ERROR_MS = 12_000; // how long an error stays in the status line
const SIDEBAR_W = 248; // px; the width the file tree starts with and returns to on a double click
const SIDEBAR_KEY = "ayaz.sidebarWidth";
const SIDEBAR_CLOSE = 100; // dragging the edge below this width closes the tree
const clampSidebar = (w: number) => Math.round(Math.min(640, Math.max(160, w)));
type Dock = "bottom" | "right" | "top";
const DOCKS: Dock[] = ["bottom", "right", "top"]; // term.dock cycles them

const GIT_GAP = 300; // ms between two `git status` runs while files keep changing

// One workspace: tree on the left, editor panes in splits, status line. Every action is a command (ADR-0010).
// onSwitch opens another folder in this window: a root from the recent list, or null for the folder dialog.
// initial: a file to open in pane 1 after the session is back (settings.json in the settings window).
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
  const [topMenu, setTopMenu] = useState<{ x: number; y: number } | null>(null); // the title bar's more menu
  const moreRef = useRef<HTMLSpanElement>(null);
  const [plus, setPlus] = useState<{ x: number; y: number; id: number } | null>(null); // the + menu under a tab bar's button
  const [max, setMax] = useState(false); // the panel fills the editor area
  const panesEl = useRef<HTMLDivElement>(null);
  const titlebarTabs = useRef<HTMLDivElement>(null); // holds the active pane's tab strip, in the title bar band
  const titlebarBar = useRef<{ bar: HTMLElement; pane: number } | null>(null);
  const panelEl = useRef<HTMLDivElement>(null);
  const [panelTitle, setPanelTitle] = useState("");
  // The mockup's top bar is one band: the project cell, the active pane's tabs, the tools. The tab strip stays the
  // pane's own element (drag, menus and keyboard all keep their handlers); only its parent moves here.
  const syncTitlebarTabs = useCallback(() => {
    const host = titlebarTabs.current;
    if (!host) {
      return;
    }
    // The panel is a dock, not a group of editor tabs: its own strip stays in the panel, and the editor's tabs
    // remain in the band while the terminal has the focus.
    const paneId = ed.active === PANEL ? lastSplit.current : ed.active;
    const moved = titlebarBar.current;
    if (moved && (!moved.bar.isConnected || moved.pane !== paneId)) {
      if (moved.bar.isConnected) {
        const old = ed.paneEl(moved.pane);
        if (old) {
          old.prepend(moved.bar);
        } else {
          moved.bar.remove();
        }
      }
      moved.bar.classList.remove("in-titlebar");
      ed.paneEl(moved.pane)?.classList.remove("bar-in-titlebar");
      titlebarBar.current = null;
    }
    const pane = ed.paneEl(paneId);
    if (titlebarBar.current) {
      pane?.classList.add("bar-in-titlebar");
      return;
    }
    const bar = ed.tabBar(paneId);
    if (!bar || !bar.isConnected) {
      return;
    }
    host.append(bar);
    bar.classList.add("in-titlebar");
    pane?.classList.add("bar-in-titlebar");
    titlebarBar.current = { bar, pane: paneId };
  }, [ed]);
  useEffect(() => {
    ed.onTabs = () => requestAnimationFrame(syncTitlebarTabs);
    return () => {
      ed.onTabs = () => {};
    };
  }, [ed, syncTitlebarTabs]);
  const [floatTerm, setFloatTerm] = useState(false);
  const [floatMounted, setFloatMounted] = useState(false);
  const floatHandle = useRef<TermHandle | null>(null);
  useEffect(() => () => floatHandle.current?.dispose(), []);
  const toggleFloatTerm = () => {
    setFloatTerm((open) => {
      const next = !open;
      if (next) {
        setFloatMounted(true);
        requestAnimationFrame(() => floatHandle.current?.focus());
      } else {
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
  useEffect(() => {
    const frame = requestAnimationFrame(syncTitlebarTabs);
    return () => cancelAnimationFrame(frame);
  }, [status.pane, layout, syncTitlebarTabs]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean; warning?: boolean } | null>(null);
  const [branch, setBranch] = useState("");
  const [diag, setDiag] = useState({ errors: 0, warnings: 0 });
  const [changes, setChanges] = useState(0); // paths git reports as changed, untracked or conflicted
  const [gitStatus, setGitStatus] = useState<Record<string, string>>({});
  const [gitDetailed, setGitDetailed] = useState<FileStatus[]>([]);
  const [sideTab, setSideTab] = useState<"files" | "git">("files");
  const [lspMissing, setLspMissing] = useState<ReadonlySet<string>>(new Set()); // servers not found in PATH
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [showCmdline, setShowCmdline] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showDocs, setShowDocs] = useState<string | false>(false);
  const lastActivePaneRef = useRef<number | null>(null);

  const openDocs = (docId: string | false) => {
    if (docId !== false) {
      lastActivePaneRef.current = ed.active;
    }
    setShowDocs(docId);
  };
  const [updateState, setUpdateState] = useState<UpdateState>(() => updaterStore.state);
  const [updateInfo, setUpdateInfo] = useState(() => updaterStore.info);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(() => updaterStore.progress);
  const [copying, setCopying] = useState<{ name: string; percent: number } | null>(null); // a big Finder drop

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
  const [bindings, setBindings] = useState<Binding[] | null>(null);
  const tree = useRef<TreeHandle>(null);
  const quitRef = useRef<(force: boolean) => Promise<unknown>>(() => Promise.resolve());
  const lastCloseAttempt = useRef<number>(0);
  const splitFrom = useRef(new Map<number, number>()); // new pane → the pane it was split from
  const openNext = useRef(new Map<number, string>()); // new panes → the file they show once mounted (open to the side)
  const moveTermNext = useRef(new Map<number, { fromId: number; title?: string }>());
  const previewNext = useRef(new Set<number>()); // new panes that turn into a Markdown preview once mounted
  const previews = useRef(new Set<number>()); // panes showing a preview
  const sidebarKey = "ayaz.sidebar";
  const [sidebar, setSidebar] = useState(() => {
    try {
      return localStorage.getItem(sidebarKey) !== "off";
    } catch {
      return true;
    }
  });
  const [side, setSide] = useState(() => settings().sidebar);
  const [sidebarW, setSidebarW] = useState(() => {
    try {
      return clampSidebar(Number(localStorage.getItem(SIDEBAR_KEY)) || SIDEBAR_W);
    } catch {
      return SIDEBAR_W;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, String(sidebarW));
    } catch {
      /* a convenience */
    }
  }, [sidebarW]);
  const [bar, setBar] = useState(() => settings().statusline);
  const [zen, setZen] = useState(false);
  const sidebarOn = useRef(sidebar);
  sidebarOn.current = sidebar;
  // flushSync: the tree must be shown before it can take the focus.
  const showSidebar = (on: boolean) => {
    flushSync(() => setSidebar(on));
    try {
      localStorage.setItem(sidebarKey, on ? "on" : "off");
    } catch {
      /* a convenience */
    }
  };
  useEffect(() => restoreTabs(ed), [ed]);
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
          if (path.endsWith(".svg")) {
            ed.showViewer(id, path);
          } else if (path.endsWith(".html") || path.endsWith(".htm")) {
            ed.showViewer(id, PREVIEW + path);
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
  const msgTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const setTransientMsg = (m: { text: string; error?: boolean; warning?: boolean } | null) => {
    clearTimeout(msgTimer.current);
    setMsg(m);
    if (m && !m.error && !m.warning) {
      msgTimer.current = setTimeout(() => setMsg(null), 3000);
    }
  };
  // An error fades, so a later one is not read as an old one; sticky ones (a broken config, unsaved text that is not backed
  // up) stay until another message replaces them.
  const fail = (text: string, sticky = false) => {
    clearTimeout(msgTimer.current);
    setMsg({ text, error: true });
    notify.fail(text, sticky ? 0 : 5500);
    if (!sticky) {
      msgTimer.current = setTimeout(() => setMsg(null), ERROR_MS);
    }
  };
  const say = (text: string) => {
    notify.say(text);
    setTransientMsg({ text });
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
      ),
    [ed],
  );
  useEffect(() => {
    ed.onBreakpointsChanged = (path, bps) => {
      dbg.breakpointsChanged(path, bps);
    };
    ed.onTestClick = () => void run("test.nearest");
    return () => {
      clearTimeout(msgTimer.current);
      dbg.dispose();
    };
  }, [ed, dbg]);
  useEffect(
    () =>
      setLspMessages(ws.id, (text, level) => {
        if (level === "error" || level === "warning") {
          setMsg({ text, error: level === "error", warning: level === "warning" });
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
        setPanel(null);
        return ed.focus(lastSplit.current);
      }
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
      setLayout(next);
    };

    // Split panes only; from the panel, the split pane used last is split.
    const splitPane = (dir: "row" | "col", term?: TermOptions, at?: number, before = false) => {
      const from = at ?? (ed.active === PANEL ? lastSplit.current : ed.active);
      const nid = Math.max(...panes(lay.current)) + 1;
      if (term) {
        termFor.current.set(nid, term);
      } else {
        splitFrom.current.set(nid, from);
      }
      setLayout(split(lay.current, from, dir, nid, before));
      return nid;
    };

    // A shell that exits closes its pane (Editors finds the pane, it may have moved); the last pane turns back into an editor.
    mdLinks.open = (p) => run("file.open", p);
    setDropHandler((path, id, zone, fromPane) => {
      const isPanel = path === "__panel_term__" || fromPane === PANEL;
      const isTerm = isPanel || path.startsWith("term://");
      const termTitle = isPanel ? ed.termTitle(PANEL) || panelTitle || "shell" : path.slice(7);

      if (fromPane === id && zone === "center") {
        ed.focus(id);
        return;
      }

      if (isTerm) {
        const fromId = isPanel ? PANEL : fromPane;
        if (isPanel && !ed.isTerm(PANEL)) {
          return;
        }

        if (id === PANEL) {
          const ok = ed.moveTerminal(fromId, PANEL, termTitle);
          if (ok) {
            setPanel("shown");
            setPanelTitle(termTitle);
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
          moveTermNext.current.set(newPane, { fromId, title: termTitle });
          if (isPanel) {
            setPanel(null);
            setMax(false);
            setPanelTitle("");
          }
        } else {
          const ok = ed.moveTerminal(fromId, id, termTitle);
          if (ok) {
            if (isPanel) {
              setPanel(null);
              setMax(false);
              setPanelTitle("");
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
        () => ed.focus(id),
        (e) => fail(errText(e)),
      );
    });
    ed.onTermExit = (id) => (panes(lay.current).length > 1 ? void closePane(true, id) : ed.replace(id));
    ed.onTabMenu = (at, path, id) => {
      const items: MenuItem[] = [{ label: "Close", run: () => void ed.tabClose(path, id) }];
      if (path.startsWith("term://")) {
        items.push({
          label: "Move to bottom panel",
          run: () => {
            const title = path.slice(7);
            const cwd = ed.termCwd(id) || undefined;
            setPanel("shown");
            requestAnimationFrame(() => {
              const moved = ed.moveTerminal(id, PANEL, title);
              if (!moved) {
                ed.replace(PANEL, { ws: ws.id, dir: cwd });
              }
              setPanelTitle(title);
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
      termSplit(shellLine(args.args), { dir: args.cwd });
      return { processId: 1000 };
    };

    ed.onDiffSplit = async (path: string) => {
      const headPath = `head://${path}`;
      const existing = ed.findPaneWithPath(headPath);
      if (existing !== null && panes(lay.current).includes(existing)) {
        if (panes(lay.current).length > 1) {
          await closePane(true, existing);
          return;
        }
      }
      try {
        await files.gitHead(path);
      } catch (e) {
        fail(`HEAD version not available for ${path}: ${errText(e)}`);
        return;
      }
      const nid = splitPane("row", undefined, ed.active, true);
      openNext.current.set(nid, headPath);
    };

    // A terminal as a tab of the active pane, beside its files; the panel and unusual panes get a split instead.
    const termTab = (cmd?: string) => {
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
      qf,
      tree,
      run,
      say,
      fail,
      setPicker,
      prompt,
      closePane,
      task: (t, o) => runTask(t, false, o?.onText),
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
    const runTask = ({ name, cmd: raw }: ProjectTask, expand = true, onText?: (text: string, done: boolean) => void) => {
      lastTask = () => runTask({ name, cmd: raw }, expand, onText); // unexpanded, so <Space>rl uses the file that is active then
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

    const keysFor = (id: string) => bindingsRef.current?.find((b) => b.command === id)?.keys;

    const off = commands.register(
      ...fileCommands(c),
      ...findCommands(c, q),
      ...harpoonCommands(c),
      ...testCommands(c),
      ...lspCommands(c, q),
      ...gitCommands(c),
      ...debugCommands(c),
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
        id: "view.cmdline",
        title: "Open command line (:)",
        run: () => setShowCmdline(true),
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

          const isMd = b.path.endsWith(".md");
          const isSvg = b.path.endsWith(".svg");
          const isHtml = b.path.endsWith(".html") || b.path.endsWith(".htm");

          if (!isMd && !isSvg && !isHtml) {
            return fail("The preview is for Markdown, Typst, LaTeX, SVG and HTML files");
          }

          const open = [...previews.current].find((id) => ed.pathOf(id) === b.path);
          if (open !== undefined) {
            return closePane(true, open);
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
        title: "Toggle file tree",
        run() {
          const on = !sidebarOn.current;
          if (!on && document.activeElement?.closest(".sidebar")) {
            ed.focus(ed.active);
          }
          showSidebar(on);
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
            async query(q) {
              const recent = recentFolders()
                .filter((f) => f.root !== ws.root)
                .map((f) => {
                  const shortened = f.root.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
                  return {
                    label: f.name,
                    hint: shortened,
                    root: f.root,
                    icon: folderIcon(false),
                  };
                });
              const items = [...recent, { label: "Open folder…", hint: "dialog", icon: folderIcon(true) }];
              return items.filter(
                (it) =>
                  !q ||
                  it.label.toLowerCase().includes(q.toLowerCase()) ||
                  ((it as { root?: string }).root && (it as { root?: string }).root!.toLowerCase().includes(q.toLowerCase())) ||
                  (it.hint && it.hint.toLowerCase().includes(q.toLowerCase())),
              );
            },
            pick: (it) => switchProject((it as { root?: string }).root ?? (it.hint === "dialog" ? null : it.label)),
          }),
      },
      { id: "pane.close", title: "Close pane (:q)", run: (a) => closePane(bang(a).force) },
      { id: "pane.splitDown", title: "Split pane down (:split)", run: () => splitPane("col") },
      { id: "pane.splitRight", title: "Split pane right (:vsplit)", run: () => splitPane("row") },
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
          if (!sidebarOn.current) {
            showSidebar(true);
          }
          setSideTab("files");
          tree.current?.focus();
        },
      },
      {
        id: "git.status",
        title: "Show Git changes in sidebar (<Space>gs)",
        run() {
          if (!sidebarOn.current) {
            showSidebar(true);
          }
          setSideTab("git");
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
        run(a) {
          if (a) {
            const doc = findDoc(a);
            if (doc) {
              openDocs(doc.id);
            } else {
              run("app.docsTopics", a);
            }
          } else {
            openDocs(DOC_ITEMS[0].id);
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
              return DOC_ITEMS.filter((d) => d.title.toLowerCase().includes(ql) || d.id.includes(ql)).map((d) => ({
                label: d.title,
                hint: d.id,
              }));
            },
            pick: (it) => openDocs(it.hint ?? DOC_ITEMS[0].id),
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
          ed.replace(PANEL, { ws: ws.id, dir: cwd });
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
        title: "Run a task (settings.json, Makefile, Taskfile)",
        async run() {
          const tasks = await loadTasks();
          if (!tasks.length) {
            return fail('No tasks yet: add "tasks" to settings.json (Cmd+,) or a Makefile or Taskfile.yml');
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
        title: "Command palette (:keymap)",
        run: (a) => {
          const taskList = loadTasks();
          setPicker({
            title: "Commands",
            initial: a,
            async query(q) {
              const cs = commands.list();
              const byTitle = new Map(cs.map((c) => [c.title, c]));
              // The project's tasks sit among the commands as "Task: name".
              const tasks = new Map((await taskList).map((t) => [`Task: ${t.name}`, t]));
              const titles = [...byTitle.keys(), ...tasks.keys()];
              // Nothing typed: the commands you used last come first.
              const recent = recentCommands().filter((t) => titles.includes(t));
              const ms = q.trim()
                ? await backend.rank(titles, q, LIMIT)
                : [...recent, ...titles.filter((t) => !recent.includes(t))].map((path) => ({ path, positions: [] }));
              const found = ms.map((m): Item => {
                const t = tasks.get(m.path);
                if (t) {
                  return { label: m.path, positions: m.positions ?? [], icon: commandIcon("task.run"), hint: t.cmd };
                }
                const cmd = byTitle.get(m.path)!;
                return { label: m.path, positions: m.positions ?? [], icon: commandIcon(cmd.id), hint: keysFor(cmd.id) };
              });
              // A line that reads as an ex command ("w", "%s/a/b/") runs as one: first when it looks like one, else last.
              if (!q.trim()) {
                return found;
              }
              const ex: Item = { label: `:${q.trim()}`, hint: "ex" };
              return isEx(q.trim()) ? [ex, ...found] : [...found, ex];
            },
            pick: (it) => {
              if (it.hint === "ex") {
                return ed.ex(it.label.slice(1));
              }
              rememberCommand(it.label);
              const t = it.label.startsWith("Task: ") && taskList.then((l) => l.find((x) => `Task: ${x.name}` === it.label));
              if (t) {
                return void t.then((x) => x && runTask(x));
              }
              const c = commands.list().find((x) => x.title === it.label);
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

    if (settingsError()) {
      fail(settingsError(), true);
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
          } catch (e) {
            fail(errText(e), true);
          }
          const all = mergeKeymap(defaultKeymap(), user);
          const normal = all.filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(all);
        },
        (e) => {
          fail(errText(e), true);
          const normal = defaultKeymap().filter((b) => b.context === "normal");
          installVim(run, normal, (keys) => seq.current?.prime(keys, normal));
          installPaletteKey();
          setBindings(defaultKeymap());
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
          fail(snippetsError(), true);
        }
        return;
      }
      loadSettings(await backend.settings().catch(() => ""));
      if (settingsError()) {
        fail(settingsError(), true);
      }
      setSide(settings().sidebar);
      setBar(settings().statusline);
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
    const progress = backend.onDropProgress(ws.id, ({ name, done, total }) =>
      setCopying({ name, percent: Math.min(100, Math.floor((done * 100) / total)) }),
    );
    const dropped = backend.onDropped(ws.id, ({ paths, errors }) => {
      setCopying(null);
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

  // A commit or checkout (lazygit in the terminal, too): new HEAD for the gutter, maybe a new branch.
  useEffect(() => {
    const load = () => {
      void files.gitBranch().then(setBranch, () => setBranch(""));
      loadGit();
    };
    load();
    return backend.onGitChanged(ws.id, () => {
      load();
      ed.gitChanged();
    });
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
            failed = "";
          },
          (e) => {
            if (errText(e) !== failed) {
              fail(`Unsaved changes not backed up: ${(failed = errText(e))}`, true);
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
          const disk = await files.readText(s.path).then(
            (f) => lf(f.content),
            () => "",
          );
          if (disk === s.text) {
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
              void (
                i === 0
                  ? ed.open(s.path).then(async () => {
                      const b = await ed.edit(s.path, [diff(ed.buffers.get(s.path)!.state.doc.toString(), s.text)]);
                      ed.buffers.adoptSwap(b);
                    })
                  : files.swapRemove(s.path)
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

  useEffect(
    () =>
      backend.onLspStatus(ws.id, (s) => {
        if (s.state === "missing") {
          setLspMissing((m) => new Set(m).add(s.lang));
          fail(`${s.command} not found in PATH, no language features from it. Install: ${installHint(s.lang)}`);
        }
        if (s.state === "nocdb") {
          setMsg({
            text: "clangd: no compile_commands.json, flags are guessed (cmake -DCMAKE_EXPORT_COMPILE_COMMANDS=ON, or bear -- make)",
          });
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

  if (!bindings) {
    return null;
  }

  const rs = rects(layout);
  const rawMode = status.mode || (isVim() ? "normal" : "standard");
  const modeKey = rawMode.trim().split(" ")[0].toLowerCase();
  const modeTip = isVim() ? `Vim mode: ${modeKey}` : `Standard mode: ${modeKey}`;

  const mode = (
    <>
      <span className={`mode ${modeKey}`} title={modeTip}>
        {modeKey}
      </span>
      {status.recording !== undefined && (
        <span className="recording" title="Recording a macro: q stops it">
          recording @{status.recording}
        </span>
      )}
    </>
  );
  const click = (id: string, arg?: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    run(id, arg);
  };
  const tip = (text: string, id: string) => {
    const keys = bindings.find((b) => b.command === id)?.keys;
    return keys ? `${text} (${keys})` : text;
  };
  const go = (id: string, arg?: string) => () => run(id, arg);
  const branchEl = branch && (
    <Seg
      className={`branch ${changes > 0 ? "dirty" : "clean"}`}
      title={tip(
        changes > 0 ? `Git branch: ${branch} (${changes} changed paths)` : `Git branch: ${branch} (clean)`,
        "git.status",
      )}
      onPress={() => {
        showSidebar(true);
        setSideTab("git");
      }}
    >
      {branch}
      {changes > 0 && (
        <span className="changes" title={`${changes} changed paths`}>
          {changes} changed
        </span>
      )}
    </Seg>
  );
  const isTerm = status.path?.startsWith("term://") ?? false;
  const termName = isTerm && status.path ? status.path.slice(7) : null;
  const dir = isTerm ? "" : status.path?.slice(0, status.path.lastIndexOf("/") + 1);
  const file = isTerm ? (
    <span className="file" title={status.path ?? undefined}>
      <span className="dir">terminal</span>
      <span className="name">{termName || "shell"}</span>
    </span>
  ) : (
    <span className="file" title={status.path ?? undefined}>
      {dir && <span className="dir">{dir}</span>}
      <span className="name">{status.path?.slice(dir?.length) ?? "[No Name]"}</span>
      {status.dirty && <span className="dirty" title="Modified" />}
      {status.scopes?.map((s, idx) => (
        <span key={idx} className="breadcrumb-wrap">
          <span className="breadcrumb-sep">›</span>
          <button
            type="button"
            className="breadcrumb-scope"
            title={`Jump to ${s.text}`}
            onMouseDown={(e) => {
              e.preventDefault();
              const v = ed.activeView();
              if (v) {
                v.dispatch({ selection: { anchor: s.at }, effects: EditorView.scrollIntoView(s.at, { y: "center" }) });
                v.focus();
              }
            }}
          >
            {s.text}
          </button>
        </span>
      ))}
    </span>
  );
  const ft = status.path && !status.path.startsWith("term://") && !status.path.startsWith("debug://") ? extOf(status.path) : "";
  const server = status.path && serverFor(status.path)?.[1];
  const missing = !!server && lspMissing.has(server);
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
  const diagnostics = (
    <Seg
      className="diag"
      onPress={go("lsp.diagnostics")}
      title={tip(`${plural(diag.errors, "error")}, ${plural(diag.warnings, "warning")}`, "lsp.diagnostics")}
    >
      <span className={diag.errors ? "e" : "e zero"}>{diag.errors}</span>
      <span className={diag.warnings ? "w" : "w zero"}>{diag.warnings}</span>
    </Seg>
  );
  // Left: mode, branch and diagnostics; then the message; right: language server, indent, line ending, filetype, position.
  const line = (
    <>
      {mode}
      {branchEl}
      {diagnostics}
      <span role="status" className={msg?.error ? "msg error" : msg?.warning ? "msg warning" : "msg"}>
        {msg?.text}
      </span>
      <span className="meta">
        {debug !== "idle" && (
          <span className="debug" title="Debugger: <Space>dq stops it">
            DEBUG {debug}
          </span>
        )}
        {server && (
          <Seg
            className={missing ? "lsp missing" : "lsp"}
            onPress={palette}
            title={missing ? `${server} not found in PATH` : `Language server: ${server}`}
          >
            {server}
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
        {status.words !== undefined && <Seg title="Words in this file">{plural(status.words, "word")}</Seg>}
        {status.indent && (
          <Seg onPress={palette} title="Indentation of this file">
            {status.indent}
          </Seg>
        )}
        {status.eol && (
          <Seg onPress={palette} title="Line endings of this file are kept on save">
            {status.eol}
          </Seg>
        )}
        {status.plain && <Seg title="A line over 20,000 characters: syntax highlighting is off for this file">plain text</Seg>}
        {copying && (
          <Seg title={`Copying "${copying.name}" into the folder: ${copying.percent}%`}>⇣ Copying {copying.percent}%</Seg>
        )}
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
        {ft && (
          <span className="filetype" title="Language">
            {ft}
          </span>
        )}
        <Seg className="location" onPress={go("view.cmdline")} title="Command line (:)">
          {status.info ?? `${status.line}:${status.col}`}
        </Seg>
      </span>
    </>
  );
  return (
    <div
      className={`workbench${max && panel === "shown" ? " max" : ` dock-${dock}`}${sidebar ? ` sidebar-${side}` : " nosidebar"} bar-${bar}${zen ? " zen" : ""}${panes(layout).length === 1 ? " single-pane" : ""}`}
      style={{ "--sidebar-w": `${sidebarW}px` } as React.CSSProperties}
      data-ws={ws.id}
    >
      {/* Title bar across the full width; the Neovim laststatus=3 statusline sits under the code (shell.css). */}
      <header className="titlebar">
        <div className="titlebar-left">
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
            <AyazLogo size={12} variant="frost" className="titlebar-project-logo" />
            <span className="titlebar-project-name">{ws.name}</span>
          </button>
        </div>
        <div className="titlebar-tabs" ref={titlebarTabs} />
        <span className="titlebar-file">{file}</span>
        <span className="titlebar-tools">
          {tool("find.commands", "Command palette", "\uf11c")}
          <span className="titlebar-more" ref={moreRef}>
            <IconButton
              icon={<Ellipsis />}
              label="More"
              onPress={() => {
                const at = moreRef.current?.getBoundingClientRect();
                if (at) {
                  setTopMenu({ x: at.right - 220, y: at.bottom });
                }
              }}
            />
          </span>
        </span>
      </header>
      {bar === "top" && <header className="statusline">{line}</header>}
      <aside className="sidebar" hidden={!sidebar}>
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
              showSidebar(false); // dragged shut, like Cmd+B; the width stays for next time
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
              Files
            </button>
            <button
              type="button"
              className={`sidebar-tab git ${sideTab === "git" ? "active" : ""}`}
              title="Git"
              aria-label="Git"
              onClick={() => setSideTab("git")}
            >
              Git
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
            onLeave={() => ed.focus(ed.active)}
            onCommand={run}
          />
        ) : (
          <GitChanges
            status={gitStatus}
            detailedFiles={gitDetailed}
            branch={branch}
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
            onLeave={() => ed.focus(ed.active)}
            onLazygit={() => run("term.lazygit")}
            onPush={() => run("git.push")}
            onPull={() => run("git.pull")}
            onFetch={() => run("git.fetch")}
            onBranch={() => run("git.branch")}
            onRebase={() => run("git.rebase")}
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
      <div className="panes" ref={panesEl}>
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
            style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
            edge={{ left: r.x > 0, top: r.y > 0 }}
            onClose={
              rs.size > 1
                ? () => {
                    ed.focus(id);
                    run("pane.close");
                  }
                : undefined
            }
            mount={(el) => {
              const termMove = moveTermNext.current.get(id);
              moveTermNext.current.delete(id);

              if (termMove) {
                splitFrom.current.delete(id);
                termFor.current.delete(id);
                ed.attach(id, el);
                ed.moveTerminal(termMove.fromId, id, termMove.title);
                ed.focus(id);
                say("Moved terminal to editor tab");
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
                if (fromPath?.endsWith(".svg")) {
                  ed.showViewer(id, fromPath);
                } else if (fromPath?.endsWith(".html") || fromPath?.endsWith(".htm")) {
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
                void ed.open(side, id).then(
                  () => {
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
            keys={(id) => bindings?.find((b) => b.command === id)?.keys}
            run={run}
            switchTo={switchProject}
          />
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
      {panel && (
        <div
          className="panel"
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
            <button
              type="button"
              className="tab active term"
              tabIndex={-1}
              onMouseDown={(e) => {
                if (e.button === 0) {
                  startDrag(e, "__panel_term__", PANEL, panelTitle);
                }
              }}
            >
              <span className="tab-name">{panelTitle}</span>
              <span className="tab-close" title="Hide terminal panel" onMouseDown={click("term.panel")} />
            </button>
            <span className="panel-tools">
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
              ed.attach(PANEL, el, undefined, {
                ws: ws.id,
                onExit: () => {
                  const focused = ed.active === PANEL;
                  setPanel(null);
                  if (focused) {
                    ed.focus(lastSplit.current);
                  }
                },
              });
              setPanelTitle(ed.termTitle(PANEL));
              return () => ed.detach(PANEL);
            }}
          />
        </div>
      )}
      {bar === "bottom" && <footer className="statusline bottom">{line}</footer>}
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
      {topMenu && (
        <ContextMenu
          at={topMenu}
          onClose={() => setTopMenu(null)}
          items={[
            {
              label: "New file",
              glyph: "\uea7f",
              run: () => {
                ed.focus(ed.active === PANEL ? lastSplit.current : ed.active);
                void run("file.new");
              },
            },
            {
              label: "New folder",
              glyph: "\uea80",
              run: () => {
                ed.focus(ed.active === PANEL ? lastSplit.current : ed.active);
                void run("file.new", "dir");
              },
            },
            {
              label: "New terminal",
              glyph: "\uf120",
              run: () => {
                ed.focus(ed.active === PANEL ? lastSplit.current : ed.active);
                void run("term.tab");
              },
            },
            { label: "Terminal panel", glyph: "\uf120", run: () => void run("term.panel") },
            { label: "Sidebar", glyph: "\uf0c9", run: () => void run("view.sidebar") },
            { label: "Settings", glyph: "\uf013", run: () => void run("settings.open") },
          ]}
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
            if (!document.activeElement?.closest(".sidebar")) {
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
      {showCmdline && (
        <Cmdline
          mode="ex"
          commands={commands.list()}
          onExecuteEx={(cmd) => ed.ex(cmd)}
          onExecuteCommand={(id) => run(id)}
          onClose={() => {
            setShowCmdline(false);
            ed.focus(ed.active);
          }}
        />
      )}
      {showUpdateDialog && <UpdateDialog onClose={() => setShowUpdateDialog(false)} />}
      {showWhatsNew && <WhatsNewDialog version="v0.5.0" onClose={() => setShowWhatsNew(false)} />}
      {showDocs && (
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
      )}
    </div>
  );
}

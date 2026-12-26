import { CodeMirror, Vim } from "@replit/codemirror-vim";
import { EditorView } from "@codemirror/view";
import { EditorSelection, type SelectionRange } from "@codemirror/state";
import { foldAll, foldCode, toggleFold, unfoldAll, unfoldCode } from "@codemirror/language";
import { jumpToDefinition, jumpToImplementation, jumpToTypeDefinition } from "@codemirror/lsp-client";
import { selectNextOccurrence } from "@codemirror/search";
import { parseKeys, type Binding } from "../../core/keymap";
import { installSurround } from "./surround";
import { installEx } from "./ex";
import { isError, rewriteEx, vimSearchPattern } from "./pattern";
import { installStructural } from "./structural";
import { installChangeJumps } from "./changes";
import { revealCursor } from "../sticky";
import { isWrapped, numbers, wrapFor } from "../editor";

// Shows `msg` in red at the bottom, the way the library shows its own ex errors.
function showError(cm: CodeMirror, msg: string) {
  const el = document.createElement("div");
  el.className = "cm-vim-message";
  el.style.color = "red";
  el.textContent = msg;
  cm.openNotification(el, { bottom: true, duration: 15000 });
}

// An ex line with Vim patterns (:s/\(a\)/\1x/) as the library reads it; null when it can't be translated (shown).
export function vimEx(cm: CodeMirror, line: string): string | null {
  const out = rewriteEx(line);
  if (isError(out)) {
    showError(cm, out.error);
    return null;
  }
  return out;
}

// The ex and search history get the line as typed, not as translated: a recalled translation would be translated
// again and mean something else.
function keepTyped(typed: string, sent: string, search = false) {
  const h = search ? Vim.getVimGlobalState_().searchHistoryController : Vim.getVimGlobalState_().exCommandHistoryController;
  if (sent !== typed) {
    const i = h.historyBuffer.lastIndexOf(sent);
    if (i >= 0) {
      h.historyBuffer.splice(i, 1);
    }
  }
  h.pushInput(typed);
  h.reset();
}

// Vim's own ":" line (visual mode, the Vim tests) reaches the library through openDialog, not through Vim.handleEx.
// "/" and "?" take the same path: the library searches with JavaScript patterns ("pcre" is on), so a query goes
// through the same translation, for the search itself and for the preview on every key.
function installPatterns() {
  const open = CodeMirror.prototype.openDialog;
  CodeMirror.prototype.openDialog = function (this: CodeMirror, template, callback, options) {
    const text = template instanceof Node ? (template.textContent ?? "") : "";
    const isEx = text.startsWith(":");
    const isSearch = text.startsWith("/") || text.startsWith("?");
    if (!isEx && !isSearch) {
      return open.call(this, template, callback, options);
    }
    const cm = this;
    const typedOf = (input?: unknown) => (typeof input === "string" ? input : "");
    const openWith = (cb?: Function, opts?: unknown) => open.call(cm, template, cb, opts);
    if (isEx) {
      const wrapped = (input?: unknown) => {
        const typed = typedOf(input);
        const out = rewriteEx(typed);
        const sent = isError(out) ? "" : out;
        callback?.(sent);
        // After the callback: running an empty line makes the library say "Not an editor command".
        if (isError(out)) {
          showError(cm, out.error);
        }
        keepTyped(typed, sent);
      };
      return openWith(wrapped, options);
    }
    // The query the library searches with: the pattern as JavaScript, or null after an error. `report` false keeps
    // a half-typed pattern quiet: the preview just clears instead of showing an error on every key.
    // ":set nopcre" makes the library translate Vim patterns itself; translating them twice would break them.
    const pcre = () => (Vim.getOption as (name: string, cm?: unknown) => unknown)("pcre", cm);
    const query = (typed: string, report: boolean): string | null => {
      const out = !typed || pcre() === false ? typed : vimSearchPattern(typed);
      if (isError(out)) {
        if (report) {
          showError(cm, out.error);
        }
        return null;
      }
      return out;
    };
    const opts = options ?? {};
    const keyUp = opts.onKeyUp;
    return openWith(
      (input?: unknown) => {
        const typed = typedOf(input);
        const sent = query(typed, true);
        // Nothing to search after an error, and the message stays readable instead of jumping to a stale match.
        if (sent !== null) {
          callback?.(sent);
          keepTyped(typed, sent, true);
        } else {
          // The library clears pending input in its own invalid-regex path; a pattern that fails here never reaches
          // it, so a pending "d" would otherwise wait for the next motion.
          Vim.handleKey(cm, "<Esc>", "user");
        }
      },
      keyUp
        ? {
            ...opts,
            onKeyUp: (e: KeyboardEvent, typed: string, close: (v?: string) => void) => {
              const key = Vim.vimKeyFromEvent(e);
              if (key !== "<Up>" && key !== "<Down>") {
                keyUp(e, typed ? (query(typed, false) ?? "") : "", close);
                return;
              }
              // History stays in typed-pattern space; the preview needs the translated pattern. Recall here, show the
              // typed entry, and let the core preview only the translation (a raw "\\<" would throw in its regexp).
              const h = Vim.getVimGlobalState_().searchHistoryController,
                recalled = h.nextMatch(typed, key === "<Up>") ?? typed,
                prefix = h.initialPrefix,
                iterator = h.iterator;
              close(recalled);
              keyUp({ key: "x", target: e.target } as KeyboardEvent, query(recalled, false) ?? "", close);
              h.initialPrefix = prefix;
              h.iterator = iterator;
            },
          }
        : opts,
    );
  } as typeof open;
}

// An ex line without an editor to run it in (the Settings tab): only the aliases for commands. False: it is none.
export function runExAlias(line: string): boolean {
  const [, name = "", arg = ""] = /^\s*([a-z]*)(.*)$/i.exec(line) ?? [];
  const found = EX.find(([full, prefix]) => full.startsWith(name) && name.startsWith(prefix));
  if (!found) {
    return false;
  }
  run(found[2], arg.trim());
  return true;
}

// Runs a command by ID (core/commands). Vim's maps and ex commands are global, so the latest workbench's runner wins.
export type Run = (id: string, arg?: string) => void;
let run: Run = () => {};

// Ex commands are thin aliases for commands (ADR-0010); the arg is the rest of the line (":w!" → "!", ":e! a" → "! a").
const EX: [name: string, prefix: string, command: string][] = [
  ["write", "w", "file.save"],
  ["wall", "wa", "file.saveAll"],
  ["wa", "wa", "file.saveAll"],
  ["quit", "q", "pane.close"],
  ["qa", "qa", "app.quit"],
  ["qall", "qall", "app.quit"],
  ["quitall", "quitall", "app.quit"],
  ["wq", "wq", "file.saveClose"],
  ["wqa", "wqa", "app.quitAllSave"],
  ["wqall", "wqall", "app.quitAllSave"],
  ["x", "x", "file.saveClose"],
  ["xa", "xa", "app.quitAllSave"],
  ["xall", "xall", "app.quitAllSave"],
  ["edit", "e", "file.open"],
  ["split", "sp", "pane.splitDown"],
  ["vsplit", "vs", "pane.splitRight"],
  ["terminal", "ter", "term.split"],
  ["browse", "br", "browser.open"],
  ["bnext", "bn", "tab.next"],
  ["bprevious", "bp", "tab.prev"],
  ["ls", "ls", "find.buffers"],
  ["tabnew", "tabnew", "tab.reopen"],
  ["cnext", "cn", "qf.next"],
  ["cprevious", "cp", "qf.prev"],
  ["copen", "cope", "qf.open"],
  ["Replace", "Rep", "qf.replace"],
  ["zen", "zen", "view.zen"],
  ["harpoon", "harpoon", "harpoon.menu"],
  ["TestNearest", "TestNearest", "test.nearest"],
  ["TestFile", "TestFile", "test.file"],
  ["TestAll", "TestAll", "test.all"],
  ["DebugTest", "DebugTest", "debug.test"],
  ["DebugConfig", "DebugConfig", "debug.configs"],
  ["Agent", "Agent", "agent.ask"],
  ["AgentSelect", "AgentSelect", "agent.select"],
  ["AgentHistory", "AgentHistory", "agent.history"],
  ["AgentAccept", "AgentAccept", "agent.accept"],
  ["AgentReject", "AgentReject", "agent.reject"],
  ["AgentMode", "AgentMode", "agent.mode"],
  ["Gwrite", "Gw", "git.stageFile"],
  ["Gread", "Gr", "git.discardFile"],
  ["Gcommit", "Gc", "git.commit"],
  ["Gvdiffsplit", "Gvd", "git.diffSplit"],
  ["Gdiffsplit", "Gd", "git.diffSplit"],
  ["Gdiffindex", "Gdiffi", "git.diffIndex"],
  ["Gmerge", "Gm", "git.mergeView"],
  ["checkupdate", "checkupdate", "ayaz.checkForUpdates"],
  ["whatsnew", "whatsnew", "ayaz.whatsNew"],
  ["Gpush", "Gp", "git.push"],
  ["Gpull", "Gpul", "git.pull"],
  ["Gfetch", "Gf", "git.fetch"],
  ["Grebase", "Greb", "git.rebase"],
  ["Gbranch", "Gbr", "git.branch"],
  ["buffer", "b", "buffer.open"],
  ["buffers", "buffers", "find.buffers"],
  ["ls", "ls", "find.buffers"],
  ["bnext", "bn", "tab.next"],
  ["bprevious", "bp", "tab.prev"],
  ["bdelete", "bd", "tab.close"],
  ["only", "on", "pane.only"],
  ["help", "h", "app.docs"],
  ["messages", "mes", "app.messages"],
  ["docs", "docs", "app.docs"],
];

// Whether a palette line reads as a Vim ex command (":w", ":%s/a/b/", ":3,5d") rather than words to search commands by.
const EX_WORDS = new Set([
  ...EX.flatMap(([name, prefix]) => [name, prefix]),
  "x",
  "wa",
  "qa",
  "qall",
  "wqa",
  "xa",
  "s",
  "g",
  "v",
  "d",
  "y",
  "m",
  "t",
  "co",
  "noh",
  "nohlsearch",
  "set",
  "sort",
  "norm",
  "normal",
  "reg",
  "marks",
  "h",
  "help",
  "j",
  "join",
  "k",
  "pu",
  "put",
  "r",
  "read",
  "retab",
  "ret",
]);
const EX_WITH_ARGS = new Set(["buffer", "bdelete", "edit", "write", "read", "browse", "sort", "norm", "normal", "marks", "join"]);
export function isEx(q: string): boolean {
  if (/^[\d%.,$'<>+-]/.test(q) || /[!/]/.test(q)) {
    return true;
  }
  const [word, ...rest] = q.trim().split(/\s+/);
  // "split down" is a search for a command; "e file", "edit main.go" and "set nu" are ex lines.
  // User commands start uppercase (":Replace $2 $1") and always take arguments.
  return EX_WORDS.has(word) && (!rest.length || word.length <= 3 || EX_WITH_ARGS.has(word) || /^[A-Z]/.test(word));
}

// ":" in normal mode opens the command palette in ex mode; visual mode keeps Vim's line for '<,'>.
// Only the workbench asks for it: the Vim tests in the browser type ex lines into Vim's own line.
let paletteKey = false;
export function installPaletteKey() {
  if (paletteKey) {
    return;
  }
  paletteKey = true;
  Vim.defineAction("ayazCmdline", () => run("view.cmdline"));
  Vim.mapCommand(":", "action", "ayazCmdline", {}, { context: "normal" });
}

// u and <C-r> ask here first: the workbench runs them in the pane that made the buffer's latest change (M41).
// true: done there. Not set (tests, a single pane): Vim's own undo in this view.
export const historyRoute = new WeakMap<EditorView, (redo: boolean) => boolean>();

// Global marks mA-mZ across files (M63):
export interface GlobalMark {
  path: string;
  line: number; // 0-based
  ch: number; // 0-based
}
export const globalMarks = new Map<string, GlobalMark>();
export const viewPath = new WeakMap<EditorView, () => string | undefined>();
export type MarkJump = (path: string, line: number, col: number) => void;
let markJump: MarkJump = () => {};
export function installMarkJump(mj: MarkJump) {
  markJump = mj;
}

let installed = false;
let mapped: string[] = []; // keys of the bindings mapped last, unmapped before a new keymap goes in

// codemirror-vim runs a full match at once, so for "<Space>t" next to "<Space>tc" it hands over to the
// workbench's Sequencer, which waits like Vim's timeoutlen.
export type Prime = (keys: string) => void;
let prime: Prime = () => {};

// normal: the "normal" bindings of the keymap; a second call (keymap.json saved) replaces the earlier ones.
export function installVim(r: Run, normal: Binding[], p: Prime) {
  run = r;
  prime = p;
  if (installed) {
    return mapBindings(normal);
  }
  installed = true;
  // zt, zz, zb: the library sets scrollTop itself, which goes past the scroll margin of the sticky rows.
  Vim.defineAction("scrollToCursor", (cm: CodeMirror, args) => {
    const view = cm.cm6!;
    const y = args.position === "top" ? "start" : args.position === "bottom" ? "end" : "center";
    // later: after z<CR> moved the cursor, the library scrolls to it once the key is done, which would win
    queueMicrotask(() =>
      view.dispatch({
        effects: [EditorView.scrollIntoView(view.state.selection.main.head, { y, yMargin: 0 }), revealCursor.of(null)],
      }),
    );
  });
  // <C-e> and <C-y>: the library puts the cursor on the very first line, under the sticky rows, and the scroll margin
  // then pulls the view back. Here the cursor stays below them, and one line down while there are none yet.
  Vim.defineAction("scroll", (cm: CodeMirror, args, vim) => {
    if (vim.visualMode) {
      return;
    }
    const view = cm.cm6!,
      scroller = view.scrollDOM;
    scroller.scrollTop += (args.forward ? 1 : -1) * view.defaultLineHeight * (args.repeat || 1);
    const rows = Math.max(0, ...view.state.facet(EditorView.scrollMargins).map((f) => f(view)?.top ?? 0));
    const box = scroller.getBoundingClientRect();
    // in document heights; 5 is CodeMirror's own margin around the cursor
    const top = box.top + (rows || view.defaultLineHeight) + 5 - view.documentTop,
      bottom = box.top + scroller.clientHeight - 5 - view.documentTop;
    const { doc, selection } = view.state;
    const at = view.lineBlockAt(selection.main.head);
    let line: number;
    if (at.top < top) {
      const first = view.lineBlockAtHeight(top);
      line = doc.lineAt(first.from).number + (first.top < top ? 1 : 0);
    } else if (at.bottom > bottom) {
      const last = view.lineBlockAtHeight(bottom);
      line = doc.lineAt(last.from).number - (last.bottom > bottom ? 1 : 0);
    } else {
      return;
    }
    cm.setCursor(Math.max(1, Math.min(doc.lines, line)) - 1, cm.getCursor().ch);
  });
  Vim.map("jk", "<Esc>", "insert");
  Vim.map(";", ":", "normal");

  for (const [name, prefix, command] of EX) {
    Vim.defineEx(name, prefix, (_cm, p) => run(command, (p.argString ?? "").trim()));
  }

  // Space is the leader, like most nvim setups; by default it is a synonym for l.
  Vim.unmap("<Space>", undefined as never);
  Vim.unmap("<C-w>", "normal"); // a no-op by default, and it would swallow <C-w>h etc.
  mapBindings(normal);

  // Links under the cursor and tabs; editor-only, so the tree keeps its own g keys.
  for (const [keys, command] of Object.entries({ gx: "link.browser", gf: "link.file", gt: "tab.next", gT: "tab.prev" })) {
    Vim.defineAction(keys, () => run(command));
    Vim.mapCommand(keys, "action", keys, {}, { context: "normal" });
  }

  for (const [keys, command, arg] of [
    ["ZZ", "file.saveClose", ""],
    ["ZQ", "pane.close", "!"],
  ]) {
    Vim.defineAction(keys, () => run(command, arg));
    Vim.mapCommand(keys, "action", keys, {}, { context: "normal" });
  }

  // LSP: gd, gI (implementation) and gy (type) are no-ops in files without a server; gr fills the quickfix list.
  const jumps = { "<C-]>": jumpToDefinition, gd: jumpToDefinition, gI: jumpToImplementation, gy: jumpToTypeDefinition };
  for (const [keys, cmd] of Object.entries(jumps)) {
    Vim.defineAction(keys, (cm: CodeMirror) => void cmd(cm.cm6!));
    Vim.mapCommand(keys, "action", keys, {}, { context: "normal" });
  }

  // Multi-cursor next occurrence: gb in normal and visual mode (like vscode-neovim / vim-visual-multi)
  Vim.defineAction("selectNextOccurrence", (cm: CodeMirror) => {
    if (cm.cm6) {
      selectNextOccurrence(cm.cm6);
    }
  });
  Vim.mapCommand("gb", "action", "selectNextOccurrence", {}, { context: "normal" });
  Vim.mapCommand("gb", "action", "selectNextOccurrence", {}, { context: "visual" });
  for (const [keys, command] of Object.entries({ gr: "lsp.references", K: "lsp.hover" })) {
    Vim.defineAction(keys, () => run(command));
    Vim.mapCommand(keys, "action", keys, {}, { context: "normal" });
  }

  // codemirror-vim has no folds, CM6 does.
  const folds = { za: toggleFold, zc: foldCode, zo: unfoldCode, zM: foldAll, zR: unfoldAll };
  for (const [keys, cmd] of Object.entries(folds)) {
    Vim.defineAction(keys, (cm: CodeMirror) => void cmd(cm.cm6!));
    Vim.mapCommand(keys, "action", keys, {}, { context: "normal" });
  }

  // Global cross-file marks mA-mZ (M63):
  for (let code = 65; code <= 90; code++) {
    const L = String.fromCharCode(code);
    Vim.defineAction("setMark_" + L, (cm: CodeMirror) => {
      const v = cm.cm6;
      if (!v) {
        return;
      }
      const path = viewPath.get(v)?.();
      const head = v.state.selection.main.head;
      const lineObj = v.state.doc.lineAt(head);
      const line = lineObj.number - 1;
      const ch = head - lineObj.from;
      if (path) {
        globalMarks.set(L, { path, line, ch });
      }
      const vim = (cm as unknown as { state?: { vim?: { marks?: Record<string, { clear(): void }> } } }).state?.vim;
      if (vim?.marks) {
        if (vim.marks[L]) {
          vim.marks[L].clear();
        }
        vim.marks[L] = (cm as unknown as { setBookmark(p: { line: number; ch: number }): { clear(): void } }).setBookmark({
          line,
          ch,
        });
      }
    });
    Vim.mapCommand("m" + L, "action", "setMark_" + L, {}, { context: "normal" });

    Vim.defineAction("jumpMarkLine_" + L, (cm: CodeMirror) => {
      const v = cm.cm6;
      if (!v) {
        return;
      }
      const currentPath = viewPath.get(v)?.();
      const mark = globalMarks.get(L);
      if (!mark) {
        return;
      }
      if (currentPath && mark.path !== currentPath) {
        markJump(mark.path, mark.line, 0);
        return;
      }
      const lineNo = Math.min(Math.max(mark.line + 1, 1), v.state.doc.lines);
      const lineObj = v.state.doc.line(lineNo);
      const firstNonWs = lineObj.text.search(/\S|$/);
      const pos = lineObj.from + Math.max(0, firstNonWs);
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    });
    Vim.mapCommand("'" + L, "action", "jumpMarkLine_" + L, {}, { context: "normal" });

    Vim.defineAction("jumpMarkChar_" + L, (cm: CodeMirror) => {
      const v = cm.cm6;
      if (!v) {
        return;
      }
      const currentPath = viewPath.get(v)?.();
      const mark = globalMarks.get(L);
      if (!mark) {
        return;
      }
      if (currentPath && mark.path !== currentPath) {
        markJump(mark.path, mark.line, mark.ch);
        return;
      }
      const lineNo = Math.min(Math.max(mark.line + 1, 1), v.state.doc.lines);
      const lineObj = v.state.doc.line(lineNo);
      const pos = Math.min(lineObj.from + mark.ch, lineObj.to);
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    });
    Vim.mapCommand("`" + L, "action", "jumpMarkChar_" + L, {}, { context: "normal" });
  }

  installOptions();
  installRepeats();
  installChangeJumps();
  installSurround();
  installStructural();
  installEx();
  installPatterns();

  const plain = { undo: CodeMirror.commands.undo, redo: CodeMirror.commands.redo };
  CodeMirror.commands.undo = (cm: CodeMirror) => historyRoute.get(cm.cm6!)?.(false) || plain.undo(cm);
  CodeMirror.commands.redo = (cm: CodeMirror) => historyRoute.get(cm.cm6!)?.(true) || plain.redo(cm);

  // gj/gk through CM6: codemirror-vim reads a cursor at the start of a wrapped row as the end of the row above,
  // so gk from there didn't move. In normal mode the cursor is on the char, which is drawn at the row start (assoc 1).
  let lastScreen: SelectionRange | null = null; // keeps the goal column over gj/gk in a row
  Vim.defineMotion("screenLine", (cm, head, args) => {
    const view = cm.cm6!;
    const pos = cm.indexFromPos(head);
    let r = lastScreen?.head === pos ? lastScreen : EditorSelection.cursor(pos, 1);
    for (let i = 0; i < (args.repeat ?? 1); i++) {
      r = view.moveVertically(r, !!args.forward);
    }
    lastScreen = r;
    return cm.posFromIndex(r.head);
  });
  Vim.mapCommand("gj", "motion", "screenLine", { forward: true }, {});
  Vim.mapCommand("gk", "motion", "screenLine", { forward: false }, {});
}

// :set nu / rnu / wrap. Case is not here: the library always searches with smartcase.
function installOptions() {
  const flags: [name: string, alias: string, command: string, get: (cm?: CodeMirror) => boolean][] = [
    ["number", "nu", "view.number", () => numbers().number],
    ["relativenumber", "rnu", "view.relativeNumber", () => numbers().relative],
    ["wrap", "wrap", "view.wrap", (cm) => (cm?.cm6 ? isWrapped(cm.cm6.state) : wrapFor(null))],
  ];
  for (const [name, alias, command, get] of flags) {
    // The library calls this once globally and once with the editor; without a value it asks (":set nu?").
    Vim.defineOption(name, undefined, "boolean", alias === name ? [] : [alias], (value, cm) => {
      if (value === undefined) {
        return get(cm as CodeMirror | undefined);
      }
      if (!cm) {
        run(command, value ? "on" : "off");
      }
    });
  }
}

// & repeats the last substitute on this line, gp / gP put and leave the cursor after the text.
function installRepeats() {
  // The ":" register keeps the user's last line, so @: after & still repeats that one.
  Vim.defineAction("repeatSubstitute", (cm: CodeMirror) => {
    const last = Vim.getRegisterController().getRegister(":");
    const line = last.toString();
    Vim.handleEx(cm as never, "s");
    last.setText(line);
  });
  Vim.mapCommand("&", "action", "repeatSubstitute", {}, { context: "normal" });

  // shortcut: reads the doc right after p, so the async "+ register leaves the cursor where p does; no "." repeat.
  Vim.defineAction("putAfterText", (cm: CodeMirror, args) => {
    const view = cm.cm6!;
    const { doc, selection } = view.state;
    const head = selection.main.head;
    const after = !!(args as { after?: boolean }).after;
    const register = args.registerName ?? '"';
    const linewise = Vim.getRegisterController().getRegister(register).linewise;
    for (const key of ['"', register, ...String(args.repeat ?? 1), after ? "p" : "P"]) {
      Vim.handleKey(cm as never, key, "mapping");
    }
    const next = view.state.doc;
    if (next === doc) {
      return;
    }
    let pos: number;
    if (linewise) {
      const first = next.lineAt(view.state.selection.main.head).number;
      pos = next.line(Math.min(first + next.lines - doc.lines, next.lines)).from;
    } else {
      const start = after && doc.lineAt(head).length ? head + 1 : head;
      const line = next.lineAt(start + next.length - doc.length);
      pos = Math.min(start + next.length - doc.length, Math.max(line.from, line.to - 1));
    }
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  });
  Vim.mapCommand("gp", "action", "putAfterText", { after: true } as never, { context: "normal" });
  Vim.mapCommand("gP", "action", "putAfterText", { after: false } as never, { context: "normal" });
}

// normal bindings that also work on a visual selection
const IN_VISUAL = new Set(["git.lineHistory"]);
let mappedVisual: string[] = [];

function mapBindings(normal: Binding[]) {
  for (const keys of mappedVisual) {
    Vim.unmap(keys, "visual");
  }
  mappedVisual = normal.filter((b) => IN_VISUAL.has(b.command)).map((b) => b.keys);
  for (const keys of mapped) {
    Vim.unmap(keys, "normal");
  }
  mapped = normal.map((b) => b.keys);
  normal.forEach((b, i) => {
    const action = `ayaz${i}`;
    // by key, not by string: "<C-w><" is not a prefix of "<C-w><C-w>"
    const own = parseKeys(b.keys);
    const isPrefix = normal.some((o) => {
      const other = parseKeys(o.keys);
      return other.length > own.length && own.every((k, i) => other[i] === k);
    });
    Vim.defineAction(action, () => (isPrefix ? prime(b.keys) : run(b.command, b.arg)));
    Vim.mapCommand(b.keys, "action", action, {}, { context: "normal" });
    if (IN_VISUAL.has(b.command)) {
      Vim.mapCommand(b.keys, "action", action, {}, { context: "visual" });
    }
  });
}

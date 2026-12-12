// The command ids and titles the app knows without a mounted workbench: the Settings window can open from the start
// screen, where nothing has registered commands yet. The modules build their lists without touching the context.
import type { Ctx } from "./commands/context";
import { agentCommands } from "./commands/agent";
import { debugCommands } from "./commands/debug";
import { fileCommands } from "./commands/file";
import { findCommands } from "./commands/find";
import { gitCommands } from "./commands/git";
import { harpoonCommands } from "./commands/harpoon";
import { lspCommands } from "./commands/lsp";
import { testCommands } from "./commands/tests";
import { viewCommands } from "./commands/view";
import { isMac } from "../core/keymap";
import type { CommandInfo } from "./recentCommands";

const OPEN_KEY = isMac ? "Cmd+O" : "Ctrl+Shift+O";

// The commands the workbench defines beside its own state; run functions stay there, the catalogue has their titles.
export const SHELL_TITLES: Record<string, string> = {
  "ayaz.checkForUpdates": "Ayaz: Check for updates (:checkupdate)",
  "file.info": "File info: language, position, indentation",
  "view.cmdline": "Open command line (:)",
  "view.zen": "Toggle Zen mode (<Space>uz, :zen)",
  "md.preview": "Toggle preview in a split (Markdown, Typst, LaTeX, SVG, HTML)",
  "file.openSide": "Open file in a split on the right (Cmd/Ctrl+Enter in the file pickers)",
  "view.sidebar": "Toggle file tree (pinned beside the code)",
  "app.quit": "Close window (:qa)",
  "app.quitAllSave": "Save all and close window (:wqa)",
  "file.saveAll": "Save all files (:wa)",
  "folder.switch": "Switch project (<Space>fp)",
  "folder.open": `Open folder… (${OPEN_KEY})`,
  "pane.close": "Close pane (:q)",
  "pane.splitDown": "Split pane down (:split)",
  "pane.splitRight": "Split pane right (:vsplit)",
  "pane.next": "Go to next pane (<C-w>w)",
  "pane.only": "Close all other panes (:only, <C-w>o)",
  "pane.left": "Go to left pane",
  "pane.down": "Go to pane below",
  "pane.up": "Go to pane above",
  "pane.right": "Go to right pane",
  "pane.taller": "Pane taller (<C-w>+)",
  "pane.shorter": "Pane shorter (<C-w>-)",
  "pane.wider": "Pane wider (<C-w>>)",
  "pane.narrower": "Pane narrower (<C-w><)",
  "pane.equal": "Equal pane sizes (<C-w>=)",
  "term.maximize": "Maximize terminal panel",
  "tree.focus": "Focus file tree",
  "git.status": "Show Git changes in sidebar (<Space>gs)",
  "git.toggleHistory": "Show or hide git history",
  "git.toggleGraphLines": "Toggle git graph lines",
  "ayaz.whatsNew": "What's new in Ayaz (Feature highlights)",
  "app.docs": "Docs (<F1>, :help, :help <topic>)",
  "app.docsTopics": "Docs: find topic",
  "term.dock": "Move terminal panel (bottom, right, top)",
  "term.panel": "Toggle terminal panel",
  "term.float": "Toggle floating scratch terminal (<Space>tf)",
  "term.send": "Send line or selection to terminal (<Space>ts)",
  "term.tab": "Terminal in a tab (<Space>tt)",
  "term.split": "Terminal in a split (:terminal)",
  "term.moveToEditor": "Move panel terminal to editor tab (<Space>to)",
  "term.moveToPanel": "Move terminal to bottom panel",
  "term.lazygit": "lazygit",
  "task.run": "Run a task (settings.json, Makefile, Taskfile, .vscode/tasks.json)",
  "task.last": "Run the last task again",
  "term.normal": "Terminal normal mode",
  "find.commands": "Command palette",
  "keymap.show": "Show all key bindings (:keymap)",
};

export const shellCommand = (id: keyof typeof SHELL_TITLES) => ({ id, title: SHELL_TITLES[id] });

// A context that throws if a factory reads it while building its list; they only close over it.
const unused = (what: string) =>
  new Proxy(function () {}, {
    apply() {
      throw new Error(`command list read ${what}`);
    },
    get(_t, p) {
      throw new Error(`command list read ${what}.${String(p)}`);
    },
  });
const stub = new Proxy({}, { get: (_t, p) => unused(String(p)) }) as unknown as Ctx;

// Every registered command, for Settings before a workbench has published its list.
export function fallbackCommands(): CommandInfo[] {
  return [
    ...fileCommands(stub),
    ...findCommands(stub, stub as never),
    ...harpoonCommands(stub),
    ...testCommands(stub),
    ...lspCommands(stub, stub as never),
    ...gitCommands(stub),
    ...debugCommands(stub),
    ...agentCommands(stub),
    ...viewCommands(stub),
    ...Object.entries(SHELL_TITLES).map(([id, title]) => ({ id, title })),
  ].map(({ id, title }) => ({ id, title }));
}

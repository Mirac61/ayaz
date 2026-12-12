// The command ids and titles the app knows without a mounted workbench: the Settings window can open from the start
// screen, where nothing has registered commands yet. The modules build their lists without touching the context.
import type { Ctx } from "./commands/context";
import { agentCommands } from "./commands/agent";
import { appCommands } from "./commands/app";
import { debugCommands } from "./commands/debug";
import { fileCommands } from "./commands/file";
import { findCommands } from "./commands/find";
import { folderCommands } from "./commands/folder";
import { gitCommands } from "./commands/git";
import { harpoonCommands } from "./commands/harpoon";
import { lspCommands } from "./commands/lsp";
import { paneCommands } from "./commands/pane";
import { paletteCommands } from "./commands/palette";
import { previewCommands } from "./commands/preview";
import { sidebarCommands } from "./commands/sidebar";
import { taskCommands } from "./commands/task";
import { termCommands } from "./commands/term";
import { testCommands } from "./commands/tests";
import { viewCommands } from "./commands/view";
import type { CommandInfo } from "./recentCommands";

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
    ...appCommands(stub, stub as never),
    ...previewCommands(stub, stub as never),
    ...folderCommands(stub, stub as never),
    ...paneCommands(stub, stub as never),
    ...termCommands(stub, stub as never),
    ...sidebarCommands(stub, stub as never),
    ...taskCommands(stub, stub as never),
    ...paletteCommands(stub, stub as never),
  ].map(({ id, title }) => ({ id, title }));
}

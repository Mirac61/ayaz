// The folder switcher: the recent list, a typed path and the open-folder dialog.
import type { Command } from "../../core/commands";
import { isMac } from "../../core/keymap";
import { isRemoteMode } from "../../core/nativeBridge";
import { folderIcon } from "../../theme/icons";
import { forgetFolder, recentFolders, switchableFolders, typedFolder } from "../folders";
import type { Ctx } from "./context";

const FOLDER_ROWS = 8;
const OPEN_KEY = isMac ? "Cmd+O" : "Ctrl+Shift+O";
const REMOVE_KEY = isMac ? "Cmd+Backspace" : "Ctrl+Delete";
const HOME_RE = /^\/(?:Users|home)\/[^/]+/;

// Opening a folder is the Workbench's own job (it saves first, then swaps the window's workspace).
export interface FolderOps {
  switchProject(root: string | null): void;
}

export function folderCommands({ ws, setPicker, fail }: Ctx, ops: FolderOps): Command[] {
  const { switchProject } = ops;
  return [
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
            const remote = isRemoteMode();
            const dialog = remote ? null : { label: "Open folder…", hint: OPEN_KEY, icon: folderIcon(true) };
            const shown = recent
              .filter((it) => !needle || it.label.toLowerCase().includes(needle) || it.hint.toLowerCase().includes(needle))
              .slice(0, FOLDER_ROWS);
            if (!needle) {
              return [...(dialog ? [dialog] : []), ...shown];
            }
            // a folder whose path ends in the typed text is meant by it; a longer sibling comes after the typed path
            const meant = shown.filter((it) => [it.root, it.hint].some((p) => p.toLowerCase().endsWith(needle)));
            return [
              ...meant,
              ...(typed ? [{ label: `Open ${q.trim()}`, hint: "path", root: typed, icon: folderIcon(false) }] : []),
              ...shown.filter((it) => !meant.includes(it)),
              ...(dialog ? [dialog] : []),
            ];
          },
          // the global key is off while a picker is open
          key: isRemoteMode()
            ? undefined
            : {
                match: (e) =>
                  e.key.toLowerCase() === "o" && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.metaKey),
                run: () => void switchProject(null),
              },
          pick: (it) => switchProject((it as { root?: string }).root ?? (it.hint === OPEN_KEY ? null : it.label)),
        }),
    },
    {
      id: "folder.open",
      title: `Open folder… (${OPEN_KEY})`,
      run: () => {
        if (isRemoteMode()) {
          fail("Not available in remote mode");
          return;
        }
        void switchProject(null);
      },
    },
  ];
}

// The folder switcher: the recent list, a typed path and the open-folder dialog (or remote tree picker).
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { isMac } from "../../core/keymap";
import { isRemoteMode, remoteInfo } from "../../core/nativeBridge";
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

function parentDir(dir: string): string {
  const clean = dir.replace(/\/+$/, "");
  const i = clean.lastIndexOf("/");
  if (i <= 0) {
    return "/";
  }
  return clean.slice(0, i);
}

export function folderCommands({ ws, setPicker }: Ctx, ops: FolderOps): Command[] {
  const { switchProject } = ops;

  const openRemotePicker = (startDir?: string) => {
    let dir = startDir || ws.root || "/";
    let homeDir = "";
    let homeLoaded = false;
    const ensureHome = async () => {
      if (homeLoaded || !backend.homeDir) {
        return homeDir;
      }
      homeLoaded = true;
      try {
        homeDir = (await backend.homeDir()) || "";
      } catch {
        /* keep fallback */
      }
      if (!startDir && !dir.startsWith("/") && homeDir) {
        dir = homeDir;
      }
      return homeDir;
    };
    const expandHome = (p: string) => {
      if (p === "~") {
        return homeDir || p;
      }
      if (p.startsWith("~/") && homeDir) {
        return `${homeDir.replace(/\/+$/, "")}${p.slice(1)}`;
      }
      return p;
    };
    let cachedDir: string | null = null;
    let cachedEntries: string[] = [];
    let cachedError = "";
    let reqSeq = 0;
    const host = remoteInfo()?.host || "remote";
    setPicker({
      title: `Open remote folder (${host})`,
      placeholder: dir,
      footer: "Enter browse or open · type /path or ~/path to jump",
      async query(q) {
        await ensureHome();
        const trimmed = q.trim();
        let activeDir = dir;
        let filter = "";
        if (trimmed.startsWith("/") || trimmed === "~" || trimmed.startsWith("~/")) {
          if (trimmed.endsWith("/") && trimmed.length > 1) {
            activeDir = trimmed.replace(/\/+$/, "") || "/";
          } else {
            const idx = trimmed.lastIndexOf("/");
            if (idx >= 0) {
              activeDir = trimmed.slice(0, idx) || "/";
              filter = trimmed.slice(idx + 1).toLowerCase();
            } else {
              activeDir = trimmed;
            }
          }
        } else {
          filter = trimmed.toLowerCase();
        }
        const resolvedDir = expandHome(activeDir);
        if (cachedDir !== resolvedDir) {
          cachedDir = resolvedDir;
          cachedError = "";
          const seq = ++reqSeq;
          try {
            const entries = (await backend.subDirs?.(resolvedDir)) ?? [];
            if (seq === reqSeq) {
              cachedEntries = entries;
            }
          } catch (e) {
            if (seq === reqSeq) {
              cachedEntries = [];
              cachedError = e instanceof Error ? e.message : String(e);
            }
          }
        }
        const items: { label: string; hint?: string; root?: string; browse?: string; icon?: ReturnType<typeof folderIcon> }[] = [
          { label: `Open ${resolvedDir.replace(HOME_RE, "~")}`, hint: "current", root: resolvedDir, icon: folderIcon(true) },
        ];
        if (resolvedDir !== "/" && resolvedDir !== "~") {
          items.push({ label: "..", hint: "parent", browse: parentDir(resolvedDir), icon: folderIcon(false) });
        }
        if (cachedError) {
          items.push({ label: cachedError, hint: "error", icon: folderIcon(false) });
        }
        for (const p of cachedEntries) {
          const name = p.slice(p.lastIndexOf("/") + 1);
          if (filter && !name.toLowerCase().includes(filter)) {
            continue;
          }
          items.push({
            label: name,
            hint: "browse",
            browse: p,
            icon: folderIcon(false),
          });
        }
        return items;
      },
      pick(it) {
        const row = it as { root?: string; browse?: string };
        if (row.root) {
          switchProject(row.root);
          return;
        }
        if (row.browse) {
          void openRemotePicker(row.browse);
        }
      },
    });
  };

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
            run: () => {
              if (isRemoteMode()) {
                void openRemotePicker();
                return;
              }
              void switchProject(null);
            },
          },
          pick: (it) => {
            if (it.hint === OPEN_KEY && isRemoteMode()) {
              void openRemotePicker();
              return;
            }
            switchProject((it as { root?: string }).root ?? (it.hint === OPEN_KEY ? null : it.label));
          },
        }),
    },
    {
      id: "folder.open",
      title: `Open folder… (${OPEN_KEY})`,
      run: () => {
        if (isRemoteMode()) {
          void openRemotePicker();
          return;
        }
        void switchProject(null);
      },
    },
  ];
}

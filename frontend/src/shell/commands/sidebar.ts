// The sidebar: open it, focus it, and what its Git page shows.
import { flushSync } from "react-dom";
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { DEFAULTS, parseSettings } from "../../core/settings";
import { writeSettings } from "../../core/settingsJsonc";
import { inTree, errText, type Ctx } from "./context";

// The sidebar is the Workbench's own state (a drawer that follows the focus, a tab per page), so it is handed in.
export interface SidebarOps {
  peekRef: { current: boolean };
  sidebarOn: { current: boolean };
  graphLinesRef: { current: boolean };
  pinSidebar(on: boolean): void;
  showDrawer(): void;
  setSideTab(tab: "files" | "git"): void;
  setGitHistory(on: boolean): void;
  setGraphLines(on: boolean): void;
}

export function sidebarCommands({ ed, tree, say, fail, prompt }: Ctx, ops: SidebarOps): Command[] {
  const { graphLinesRef, peekRef, pinSidebar, setGitHistory, setGraphLines, setSideTab, showDrawer, sidebarOn } = ops;
  return [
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
      id: "settings.syncFolder",
      title: "Settings: sync through a folder… (MCP tokens in settings.json go along)",
      async run() {
        const now = await backend.syncFolder();
        prompt("Folder for settings, keymap and snippets (iCloud, Dropbox, dotfiles)", now, async (path) => {
          await backend.setSyncFolder(path).then(
            () => say(`Settings are read from ${path}`),
            (e) => fail(errText(e)),
          );
        });
      },
    },
    {
      id: "settings.syncOff",
      title: "Settings: stop syncing and use this computer's own files",
      async run() {
        await backend.setSyncFolder("").then(
          () => say("Settings are this computer's own again"),
          (e) => fail(errText(e)),
        );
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
  ];
}

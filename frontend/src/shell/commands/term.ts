// Commands on the terminal panel and the terminal tabs: dock, float, send text to them, move them between panes.
import type { Command } from "../../core/commands";
import type { TermHandle, TermOptions } from "../../terminal/terminal";
import { PANEL } from "../editors";
import { errText, type Ctx } from "./context";

export type Dock = "bottom" | "right" | "top";
export const DOCKS: Dock[] = ["bottom", "right", "top"]; // term.dock cycles them

// The panel is the Workbench's state, so the toggles that change it live there and are handed in.
export interface TermOps {
  setDock(d: Dock | ((prev: Dock) => Dock)): void;
  floatTerm: boolean;
  floatHandle: { current: TermHandle | null };
  lastSplit: { current: number };
  setPanel(p: "shown" | "hidden" | null): void;
  setMax(m: boolean): void;
  togglePanel(): void;
  toggleFloatTerm(): void;
  toggleMax(): void;
  termTab(cmd?: string): void;
  termSplit(cmd?: string, more?: Partial<TermOptions>): void;
}

export function termCommands({ ed, ws, say, fail }: Ctx, ops: TermOps): Command[] {
  const {
    floatHandle,
    floatTerm,
    lastSplit,
    setDock,
    setMax,
    setPanel,
    termSplit,
    termTab,
    toggleFloatTerm,
    toggleMax,
    togglePanel,
  } = ops;
  return [
    { id: "term.maximize", title: "Maximize terminal panel", run: toggleMax },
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
        ed.focus(target);
        if (ed.hasUnnamedText(target)) {
          termSplit(undefined, { dir: cwd });
        } else {
          ed.replace(target, { ws: ws.id, dir: cwd }, true);
        }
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
          return ed.reveal(lg.pane);
        }
        if (lg) {
          return void ed.open(`term://${lg.title}`, ed.active > 0 ? ed.active : lastSplit.current).catch((e) => fail(errText(e)));
        }
        termTab("lazygit");
      },
    },
    { id: "term.normal", title: "Terminal normal mode", run: () => ed.termNormal() },
  ];
}

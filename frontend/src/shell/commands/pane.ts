// Commands on the split panes: closing, splitting, moving the focus between them and resizing.
import type { Command } from "../../core/commands";
import type { TermOptions } from "../../terminal/terminal";
import { close, equalize, panes, type Dir, type Layout } from "../layout";
import { MAX_SPACES } from "../workspaces";
import { bang, type Ctx } from "./context";

export const STEP = 0.05; // <C-w>+/-/</>: share of the parent split (or of the window for the panel)

// The pane layout belongs to the Workbench (it is state, and a split must land in the same render it was asked for);
// these commands only reach for it through here.
export interface PaneOps {
  lay: { current: Layout };
  lastSplit: { current: number };
  setLayout(l: Layout): void;
  splitPane(dir: "row" | "col", term?: TermOptions, at?: number, before?: boolean): number;
  move(d: Dir): void;
  grow(dir: "row" | "col", d: number): void;
  // A pane that was just split and still shows nothing takes the file it was opened for.
  openNext: { current: Map<number, string> };
  newDir(from?: number): "row" | "col"; // where a pane goes when nobody said
  goSpace(n: number): void;
  moveToSpace(n: number): void;
}

export function paneCommands({ closePane, ed, fail }: Ctx, ops: PaneOps): Command[] {
  const { lay, lastSplit, openNext, setLayout, splitPane, move, grow, newDir, goSpace, moveToSpace } = ops;
  const spaces = Array.from({ length: MAX_SPACES }, (_, i) => i + 1);
  return [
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
      run(a) {
        const ids = panes(lay.current);
        const keep = ids.includes(ed.active) ? ed.active : ids.includes(lastSplit.current) ? lastSplit.current : ids[0];
        // One layout update: lay.current only follows after a render, so closePane in a loop would undo itself.
        let next = lay.current;
        let unsaved = false;
        for (const id of ids) {
          if (id === keep) {
            continue;
          }
          if (!bang(a).force && ed.hasUnnamedText(id)) {
            unsaved = true;
          } else {
            next = close(next, id) ?? next;
          }
        }
        if (unsaved) {
          fail("Unsaved text in [No Name] (add ! to discard)");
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
    {
      id: "file.openSide",
      title: "Open file in a split (Cmd/Ctrl+Enter in the file pickers)",
      run(a) {
        if (!a) {
          return fail("Pick a file with Cmd+Enter (Ctrl+Enter) in Find files, Recent files or Buffers");
        }
        openNext.current.set(splitPane(newDir()), a.replace(/^\.\//, ""));
      },
    },
    ...spaces.map((n) => ({ id: `workspace.goto${n}`, title: `Workspace ${n}`, run: () => goSpace(n) })),
    ...spaces.map((n) => ({ id: `workspace.move${n}`, title: `Move pane to workspace ${n}`, run: () => moveToSpace(n) })),
  ];
}

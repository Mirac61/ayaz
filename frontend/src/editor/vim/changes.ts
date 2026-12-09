import { Vim, type CodeMirror } from "@replit/codemirror-vim";
import { StateEffect, StateField } from "@codemirror/state";

// Vim's change list: g; goes to older changes, g, to newer ones. One entry per line, like Vim.
const KEEP = 100;
const moveTo = StateEffect.define<number>();

export const changeList = StateField.define<{ list: number[]; at: number }>({
  create: () => ({ list: [], at: 0 }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(moveTo)) {
        value = { list: value.list, at: e.value };
      }
    }
    if (!tr.docChanged) {
      return value;
    }
    let pos = -1;
    tr.changes.iterChangedRanges((_a, _b, from) => {
      pos = from;
    });
    const line = tr.newDoc.lineAt(pos).number;
    const list = value.list.map((p) => tr.changes.mapPos(p)).filter((p) => tr.newDoc.lineAt(p).number !== line);
    list.push(pos);
    const kept = list.slice(-KEEP);
    return { list: kept, at: kept.length };
  },
});

export function installChangeJumps() {
  Vim.defineAction("changeJump", (cm: CodeMirror, args) => {
    const view = cm.cm6!;
    const value = view.state.field(changeList, false);
    if (!value?.list.length) {
      return;
    }
    const step = ((args as { older?: boolean }).older ? -1 : 1) * (args.repeat ?? 1);
    const at = Math.max(0, Math.min(value.list.length - 1, value.at + step));
    const line = view.state.doc.lineAt(value.list[at]);
    const pos = Math.min(value.list[at], Math.max(line.from, line.to - 1));
    view.dispatch({ selection: { anchor: pos }, effects: moveTo.of(at), scrollIntoView: true });
  });
  Vim.mapCommand("g;", "action", "changeJump", { older: true } as never, { context: "normal" });
  Vim.mapCommand("g,", "action", "changeJump", { older: false } as never, { context: "normal" });
}

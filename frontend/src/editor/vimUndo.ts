import { history } from "@codemirror/commands";
import { EditorState, type Extension, StateEffect, StateField, Transaction } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";

// Undo steps as in Vim: one normal-mode command is one step, and so is one insert, together with the change that
// opened it (cw, cc, s, o). CM6 alone splits cw + text into two steps and cuts an insert at every 500 ms pause.

// Changes made in one synchronous run (one key) share a stamp; the next task gets a new one.
let stamp = 0,
  armed = false;
function taskStamp(): number {
  if (!armed) {
    armed = true;
    stamp++;
    queueMicrotask(() => (armed = false));
  }
  return stamp;
}

interface Session {
  insert: boolean;
  // the insert began with a change of the same key (cw, o): its first text joins that change
  joinFirst: boolean;
  // the insert has changed the text already
  started: boolean;
  // stamp of the last change
  last: number;
}

const setInsert = StateEffect.define<{ insert: boolean; joinFirst: boolean }>();

const session = StateField.define<Session>({
  create: () => ({ insert: false, joinFirst: false, started: false, last: -1 }),
  update(s, tr) {
    for (const e of tr.effects) {
      if (e.is(setInsert)) {
        s = { ...s, insert: e.value.insert, joinFirst: e.value.joinFirst, started: false };
      }
    }
    if (!tr.docChanged) {
      return s;
    }
    // a change outside this history (another pane's edit) ends the insert's step; the next text starts a new one
    if (tr.annotation(Transaction.addToHistory) === false) {
      return { ...s, started: false, joinFirst: false };
    }
    return { ...s, started: s.insert, last: taskStamp() };
  },
});

export function joinToEvent(tr: Transaction): boolean {
  const s = tr.startState.field(session, false);
  if (!s) {
    return false;
  }
  if (s.insert) {
    return s.started || s.joinFirst;
  }
  // one command that dispatches several changes (a repeat, a join) is still one step
  return s.last === taskStamp();
}

const modes = ViewPlugin.define((view) => {
  const cm = getCM(view);
  let gone = false;
  const onMode = (e: { mode: string }) => {
    const insert = e.mode === "insert" || e.mode === "replace";
    // decided now, inside the key that changed the mode; the effect itself waits until that key's update is over
    const joinFirst = insert && view.state.field(session).last === taskStamp();
    queueMicrotask(() => {
      if (!gone) {
        view.dispatch({ effects: setInsert.of({ insert, joinFirst }) });
      }
    });
  };
  cm?.on("vim-mode-change", onMode);
  // A restored state may still hold the insert of a buffer left in insert mode; this new Vim starts in its own mode.
  const insert = !!(cm?.state.vim as { insertMode?: boolean } | undefined)?.insertMode;
  if (view.state.field(session).insert !== insert) {
    queueMicrotask(() => {
      if (!gone) {
        view.dispatch({ effects: setInsert.of({ insert, joinFirst: false }) });
      }
    });
  }
  return {
    destroy() {
      gone = true;
      cm?.off("vim-mode-change", onMode);
    },
  };
});

// Vim places the cursor after the change of the same key (cw); recorded, that cursor would end the step it belongs to.
const sameKeyCursor = EditorState.transactionExtender.of((tr) =>
  !tr.docChanged && tr.selection && tr.startState.field(session, false)?.last === taskStamp()
    ? { annotations: Transaction.addToHistory.of(false) }
    : null,
);

// The Vim compartment supplies the only history extension while Vim is on, so this config replaces the standard
// 500 ms grouping rather than merging with it.
export const vimHistory = (): Extension => history({ newGroupDelay: Number.MAX_SAFE_INTEGER, joinToEvent });

export const vimUndo = (): Extension => [session, sameKeyCursor, modes];

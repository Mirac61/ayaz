import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { getCM, Vim } from "@replit/codemirror-vim";
import { vimEx } from "../editor/vim/setup";
import { scopesAt } from "../editor/vim/structure";
import { header } from "../editor/sticky";
import { isVim } from "../core/settings";

// The register a macro is being recorded into (qq … q), undefined when none.
export const recordingRegister = () => {
  const m = Vim.getVimGlobalState_().macroModeState;
  return m.isRecording ? (m.latestRegister ?? "") : undefined;
};

// Vim is between commands (no count, operator or partial keys), so a key may start a leader sequence.
export function vimIdleIn(v: EditorView | undefined): boolean {
  if (!isVim()) {
    return false;
  }
  const vim =
    v &&
    (getCM(v)?.state.vim as
      { insertMode?: boolean; visualMode?: boolean; inputState?: { keyBuffer: string[]; operator: unknown } } | undefined);
  return !!vim && !vim.insertMode && !vim.visualMode && !vim.inputState?.keyBuffer.length && !vim.inputState?.operator;
}

// Runs a line like "w" or "%s/a/b/" in the editor, as Vim's command line would.
export function runEx(v: EditorView | undefined, line: string) {
  const cm = v && getCM(v);
  const out = cm ? vimEx(cm, line) : null;
  if (cm && out !== null) {
    Vim.handleEx(cm as never, out);
  }
}

// The mode the status line shows for an editor: Vim's own while Vim is on, else `fallback`.
export function vimMode(view: EditorView, fallback: string): string {
  const cm = getCM(view);
  const vim = cm ? (cm.state.vim as { mode?: string; insertMode?: boolean; visualMode?: boolean } | undefined) : null;
  return vim?.insertMode ? "insert" : vim?.visualMode ? "visual" : vim?.mode || fallback || "normal";
}

// The innermost two AST scopes at head, for the status line's breadcrumb.
export function statusScopes(st: EditorState, head: number): { at: number; text: string }[] {
  return scopesAt(st, head)
    .slice(-2)
    .map((s) => ({ at: s.from, text: header(st.doc.lineAt(s.from).text) }));
}

// Vim's last search query in the editor; undefined before the first one.
export function lastSearchQuery(view: EditorView): RegExp | null | undefined {
  const vim = getCM(view)?.state.vim as { searchState_?: { getQuery(): RegExp | null } } | undefined;
  return vim?.searchState_?.getQuery();
}

// Tells when the editor's Vim mode changes or a command finishes (qq and q change no text and no mode).
export function watchVim(view: EditorView, on: { mode: (mode: string) => void; done: () => void }) {
  const cm = getCM(view);
  cm?.on("vim-mode-change", (e: { mode: string }) => on.mode(e.mode));
  cm?.on("vim-command-done", () => on.done());
}

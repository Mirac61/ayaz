import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import { ghostField } from "./ghost";

// <Space>gb and inline blame: who last changed the cursor line, faded after its end like GitLens, until the cursor or
// the text moves.

export interface BlameInfo {
  hash: string;
  author: string;
  time: number;
  summary: string;
  committed: boolean;
}

// "3 days ago": the biggest unit that fits, like git's own --date=relative.
export function ago(seconds: number, now = Date.now() / 1000): string {
  const d = Math.max(0, now - seconds);
  const units: [string, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [name, size] of units) {
    if (d >= size) {
      const n = Math.floor(d / size);
      return `${n} ${name}${n === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

export function blameText(b: BlameInfo, now?: number): string {
  if (!b.committed) {
    return "Not committed yet";
  }
  return `${b.author}, ${ago(b.time, now)} • ${b.hash} ${b.summary}`;
}

class BlameWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: BlameWidget) {
    return o.text === this.text;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-blame";
    s.textContent = this.text;
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

export const show = StateEffect.define<{ at: number; text: string } | null>();
export const blameField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    for (const e of tr.effects) {
      if (!e.is(show)) {
        continue;
      }
      if (!e.value) {
        return Decoration.none;
      }
      return Decoration.set(Decoration.widget({ widget: new BlameWidget(e.value.text), side: 1 }).range(e.value.at));
    }
    return tr.docChanged || tr.selection ? Decoration.none : d;
  },
});

// Nothing while text is selected, while Vim inserts, or while a ghost completion owns the end of the line.
export function blameHidden(s: EditorState, inserting: boolean): boolean {
  return !s.selection.main.empty || inserting || !!s.field(ghostField, false);
}

const theme = EditorView.baseTheme({
  ".cm-blame": {
    // a bluish grey, so it is not mistaken for a comment
    color: "color-mix(in srgb, var(--accent, #8fd0ff) 60%, var(--fg-4, #7d879a))",
    marginLeft: "3em",
    opacity: "0.6",
    whiteSpace: "pre",
    userSelect: "none",
    pointerEvents: "none",
  },
  ".cm-line:has(.cm-ghost) .cm-blame": {
    display: "none",
  },
});

export const inlineBlame: Extension = [
  blameField,
  // an inline widget after the code, so no line moves when it comes or goes
  EditorView.decorations.of((v) =>
    blameHidden(v.state, !!getCM(v)?.state.vim?.insertMode) ? Decoration.none : v.state.field(blameField),
  ),
  theme,
];

// Shows text after the end of the line the cursor is on.
export function showBlame(view: EditorView, text: string) {
  view.dispatch({ effects: show.of({ at: view.state.doc.lineAt(view.state.selection.main.head).to, text }) });
}

// Clears any active inline blame decoration on this view.
export function clearBlame(view: EditorView) {
  if (view.state.field(blameField, false)?.size) {
    view.dispatch({ effects: show.of(null) });
  }
}

// Blame sends the text of an unsaved file along; beyond about 1 MB (characters) it waits for the save.
export const blameWaitsForSave = (dirty: boolean, length: number) => dirty && length > 1_048_576;

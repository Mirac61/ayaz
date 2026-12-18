import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

// Inline git blame: who last changed the cursor line, shown calmly at the end of the line (no vertical layout shift),
// hidden automatically when ghost completion is active, when editing, or when refactoring/renaming.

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
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  ".cm-blame": {
    color: "var(--fg-4, #7d879a)",
    paddingLeft: "3ch",
    opacity: "0.65",
    fontStyle: "italic",
    whiteSpace: "pre",
    userSelect: "none",
    pointerEvents: "none",
  },
  ".cm-line:has(.cm-ghost) .cm-blame": {
    display: "none",
  },
});

export const inlineBlame: Extension = [blameField, theme];

// Shows blame text inline at the end of the cursor line (no vertical layout shift).
export function showBlame(view: EditorView, text: string) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  view.dispatch({ effects: show.of({ at: line.to, text }) });
}

// Clears any active inline blame decoration on this view.
export function clearBlame(view: EditorView) {
  if (view.state.field(blameField, false)?.size) {
    view.dispatch({ effects: show.of(null) });
  }
}

// Blame sends the text of an unsaved file along; beyond about 1 MB (characters) it waits for the save.
export const blameWaitsForSave = (dirty: boolean, length: number) => dirty && length > 1_048_576;

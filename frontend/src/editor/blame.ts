import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

// <Space>gb: who last changed the cursor line, on a line above it (the end of the line belongs to ghost completion),
// until the cursor or the text moves.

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
  constructor(
    readonly text: string,
    readonly indent: string,
  ) {
    super();
  }
  eq(o: BlameWidget) {
    return o.text === this.text && o.indent === this.indent;
  }
  toDOM() {
    const s = document.createElement("div");
    s.className = "cm-blame";
    // starts where the code of the line starts
    s.textContent = this.indent + this.text;
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

export const show = StateEffect.define<{ at: number; text: string; indent?: string } | null>();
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
      return Decoration.set(
        Decoration.widget({ widget: new BlameWidget(e.value.text, e.value.indent ?? ""), block: true, side: -1 }).range(
          e.value.at,
        ),
      );
    }
    return tr.docChanged || tr.selection ? Decoration.none : d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  ".cm-blame": {
    // a bluish grey, so it is not mistaken for a comment (same size: tabs in the indent scale with the font)
    color: "color-mix(in srgb, var(--accent, #8fd0ff) 60%, var(--fg-4, #7d879a))",
    padding: "0 6px",
    opacity: "0.75",
    whiteSpace: "pre",
    overflow: "hidden",
    textOverflow: "ellipsis",
    userSelect: "none",
    pointerEvents: "none",
  },
});

export const inlineBlame: Extension = [blameField, theme];

// Shows text above the line the cursor is on.
export function showBlame(view: EditorView, text: string) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  view.dispatch({ effects: show.of({ at: line.from, text, indent: /^\s*/.exec(line.text)![0] }) });
}

// Clears any active blame decoration on this view.
export function clearBlame(view: EditorView) {
  view.dispatch({ effects: show.of(null) });
}

// Inline blame sends the text of an unsaved file along; beyond about 1 MB (characters) it waits for the save.
export const blameWaitsForSave = (dirty: boolean, length: number) => dirty && length > 1_048_576;

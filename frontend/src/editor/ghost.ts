import { Facet, Prec, StateEffect, StateField, type EditorState, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { completionStatus, hasNextSnippetField, hasPrevSnippetField } from "@codemirror/autocomplete";
import { getCM } from "@replit/codemirror-vim";
import { settings } from "../core/settings";

// Ghost completion: a grey suggestion behind the cursor. Tab takes all of it, Cmd/Ctrl+Right one word, Esc and any
// typing that does not match it drops it. Where the text comes from is a GhostProvider; this file only shows it.

export interface GhostProvider {
  // The text to insert at pos, or null. Must stop when the signal aborts.
  suggest(doc: Text, pos: number, signal: AbortSignal): Promise<string | null>;
  // The user took `taken` of the last suggestion; whole when that was all the provider sent, with nothing held back
  // (a provider's feedback channel).
  accepted?(taken: string, whole: boolean): void;
}

// A provider that belongs to one editor (it needs the file's path): it wins over the app-wide one while it answers non-null.
export const ghostSource = Facet.define<() => GhostProvider | null, () => GhostProvider | null>({
  combine: (fs) => () => {
    for (const f of fs) {
      const p = f();
      if (p) {
        return p;
      }
    }
    return null;
  },
});

interface Ghost {
  at: number;
  text: string;
  cut: boolean; // the provider sent more than what shows (text behind the cursor): taking it all is still partial
  deco: DecorationSet;
}

class GhostWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(o: GhostWidget) {
    return o.text === this.text && o.block === this.block;
  }
  toDOM() {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = this.block ? "cm-ghost cm-ghost-block" : "cm-ghost";
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

// The keys, on a row of their own above the further lines of the suggestion, indented like the cursor line: at the end of a long line an
// inline label would widen the line and scroll the editor sideways.
class HintWidget extends WidgetType {
  constructor(readonly indent: string) {
    super();
  }
  eq(o: HintWidget) {
    return o.indent === this.indent;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-ghost-hint";
    el.append(this.indent);
    const keys = document.createElement("span");
    keys.textContent = "Tab accept · Esc dismiss";
    el.append(keys);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

// How many openers and closers of one kind find no partner in s.
function unpaired(s: string, close: string) {
  let open = 0,
    closed = 0;
  for (const c of s) {
    if (c === PAIRS[close]) {
      open++;
    } else if (c === close) {
      if (open) {
        open--;
      } else {
        closed++;
      }
    }
  }
  return { open, closed };
}

// What of a suggestion fits between the text before the cursor and the rest of its line. Models often answer with
// closers that stand behind the cursor already (closeBrackets or a picked call put them there).
// shortcut: brackets inside strings and comments count too; take them from the syntax tree if that ever misfires.
function fitLine(text: string, before: string, rest: string): string {
  // behind more than closers, further lines would land after the rest of the line
  let shown = /^[)\]};,\s]*$/.test(rest) ? text : text.split("\n")[0];
  const behind = /^[)\]}]*/.exec(rest)![0];
  for (const close of new Set(behind)) {
    let surplus = unpaired(shown, close).closed + behind.split(close).length - 1 - unpaired(before, close).open;
    while (surplus-- > 0 && shown.endsWith(close) && unpaired(shown, close).closed) {
      shown = shown.slice(0, -1);
    }
  }
  return shown;
}

// The first line sits at the cursor; the key hint and then the further lines are blocks under the cursor's line.
function build(doc: Text, at: number, text: string): DecorationSet {
  const nl = text.indexOf("\n");
  const line = doc.lineAt(at);
  const ranges = [Decoration.widget({ widget: new GhostWidget(nl < 0 ? text : text.slice(0, nl), false), side: 1 }).range(at)];
  if (nl >= 0) {
    ranges.push(Decoration.widget({ widget: new GhostWidget(text.slice(nl + 1), true), block: true, side: 2 }).range(line.to));
  }
  const indent = /^\s*/.exec(line.text)![0];
  ranges.push(Decoration.widget({ widget: new HintWidget(indent), block: true, side: 1 }).range(line.to));
  return Decoration.set(ranges, true);
}

const setGhost = StateEffect.define<{ at: number; text: string; cut?: boolean } | null>();

const make = (doc: Text, at: number, text: string, cut = false): Ghost | null =>
  text ? { at, text, cut, deco: build(doc, at, text) } : null;

export const ghostField = StateField.define<Ghost | null>({
  create: () => null,
  update(g, tr) {
    for (const e of tr.effects) {
      if (e.is(setGhost)) {
        return e.value && make(tr.newDoc, e.value.at, e.value.text, e.value.cut);
      }
    }
    if (!g) {
      return null;
    }
    // An edit elsewhere (a completion's late import) leaves the suggestion where the cursor is.
    if (tr.docChanged && !tr.changes.touchesRange(g.at)) {
      const at = tr.changes.mapPos(g.at);
      const sel = tr.newSelection;
      return sel.main.head === at && sel.main.empty && sel.ranges.length === 1 ? make(tr.newDoc, at, g.text, g.cut) : null;
    }
    if (tr.docChanged) {
      // Typing the start of the suggestion eats it; anything else drops it.
      const ins: string[] = [];
      let plain = true;
      tr.changes.iterChanges((from, to, _f, _t, text) => {
        plain &&= from === g.at && to === g.at;
        ins.push(text.toString());
      });
      const typed = ins[0] ?? "";
      if (!plain || ins.length !== 1 || !typed || !g.text.startsWith(typed)) {
        return null;
      }
      const at = g.at + typed.length;
      const next = tr.newSelection;
      return next.main.head === at && next.main.empty && next.ranges.length === 1
        ? make(tr.newDoc, at, g.text.slice(typed.length), g.cut)
        : null;
    }
    const next = tr.newSelection;
    return next.main.head === g.at && next.main.empty && next.ranges.length === 1 ? g : null;
  },
  provide: (f) => EditorView.decorations.from(f, (g) => g?.deco ?? Decoration.none),
});

// With Vim, only in insert mode (a view without the Vim plugin is in standard mode).
const modeOk = (view: EditorView) => {
  const cm = getCM(view);
  return !cm || !!(cm.state.vim as { insertMode?: boolean } | undefined)?.insertMode;
};

const inSnippet = (state: EditorState) => hasNextSnippetField(state) || hasPrevSnippetField(state);

// shortcut: a canned answer for trying the display, in dev builds only; the real providers come with their own tasks.
const fake: GhostProvider = {
  async suggest(doc, pos) {
    const line = doc.lineAt(pos);
    // At the end of a line the code starts on a new line, indented like this one, as a real provider's text does;
    // in the middle of a line it is a short piece.
    if (pos < line.to) {
      return "return err";
    }
    const indent = /^\s*/.exec(line.text)![0];
    const step = indent.includes(" ") ? "    " : "\t";
    return `\n${indent}if err != nil {\n${indent}${step}return err\n${indent}}`;
  },
};
export const suggestFake = (doc: Text, pos: number) => fake.suggest(doc, pos, new AbortController().signal);
let current: GhostProvider | null = import.meta.env.DEV ? fake : null;
export const setGhostProvider = (p: GhostProvider | null) => {
  current = p;
};

export interface GhostOptions {
  provider?: () => GhostProvider | null;
  enabled?: () => boolean;
  delayMs?: () => number;
}

class Asker {
  timer: ReturnType<typeof setTimeout> | undefined;
  ctl: AbortController | null = null;
  cm: ReturnType<typeof getCM> = null;
  gone = false;
  constructor(
    readonly view: EditorView,
    readonly o: Required<GhostOptions>,
  ) {
    this.bind();
  }

  // Leaving insert mode (Vim takes Esc before our keymap sees it) drops the suggestion and the request.
  onMode = (e?: { mode?: string }) => {
    this.cancel();
    this.drop();
    // Entering insert mode is the moment to type: ask after the pause without a first keystroke.
    // (a microtask: the cursor update that goes with the mode change cancels timers)
    if (e?.mode === "insert") {
      queueMicrotask(() => {
        if (!this.gone) {
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.ask(), this.o.delayMs());
        }
      });
    }
  };

  // Vim can be switched on after the view exists, so the listener follows the plugin.
  bind() {
    const cm = getCM(this.view);
    if (cm !== this.cm) {
      this.cm?.off("vim-mode-change", this.onMode);
      cm?.on("vim-mode-change", this.onMode);
      this.cm = cm;
    }
  }

  // Not while the update that asked is still running.
  drop() {
    queueMicrotask(() => {
      if (!this.gone && hasGhost(this.view.state)) {
        this.view.dispatch({ effects: setGhost.of(null) });
      }
    });
  }

  update(u: ViewUpdate) {
    this.bind();
    if (u.docChanged || u.selectionSet) {
      // A click or a key that moves the cursor belongs to a different spot than the one the pause began at.
      this.cancel();
    }
    if (completionStatus(u.state) === "active" && u.state.field(ghostField)) {
      this.drop();
    }
    // Only the user asks: typing, or putting the cursor somewhere (click, arrows). Not our own insert (Tab), not an
    // edit from outside, and not while a suggestion lives.
    const typing =
      u.docChanged &&
      u.transactions.some((t) => (t.isUserEvent("input") && !t.isUserEvent("input.ghost")) || t.isUserEvent("delete"));
    const moved = !u.docChanged && u.selectionSet && u.transactions.some((t) => t.isUserEvent("select"));
    if ((typing || moved) && !u.state.field(ghostField)) {
      this.timer = setTimeout(() => this.ask(), this.o.delayMs());
    }
  }

  cancel() {
    clearTimeout(this.timer);
    this.ctl?.abort();
    this.ctl = null;
  }

  ask() {
    const { view } = this;
    const state = view.state;
    const provider = state.facet(ghostSource)() ?? this.o.provider();
    const sel = state.selection.main;
    if (!provider || !this.o.enabled() || state.readOnly || !sel.empty || state.selection.ranges.length > 1) {
      return;
    }
    if (view.composing) {
      // a dead key or IME is still open: ask when it is done
      this.timer = setTimeout(() => this.ask(), this.o.delayMs());
      return;
    }
    if (completionStatus(state) === "active" || !modeOk(view) || inSnippet(state)) {
      return;
    }
    // one request at a time: a newer one replaces the running one
    this.ctl?.abort();
    const ctl = new AbortController();
    this.ctl = ctl;
    Promise.resolve()
      .then(() => provider.suggest(state.doc, sel.head, ctl.signal))
      .then(
        (text) => {
          // A late answer belongs to a document that has moved on.
          const cur = view.state.selection.main;
          if (ctl.signal.aborted || !text || view.state.doc !== state.doc || cur.head !== sel.head || !cur.empty) {
            return;
          }
          if (view.composing || completionStatus(view.state) === "active" || !modeOk(view) || inSnippet(view.state)) {
            return;
          }
          const before = state.doc.sliceString(Math.max(0, sel.head - 4000), sel.head);
          const shown = fitLine(text, before, state.sliceDoc(sel.head, state.doc.lineAt(sel.head).to));
          if (shown) {
            view.dispatch({ effects: setGhost.of({ at: sel.head, text: shown, cut: shown !== text }) });
          }
        },
        () => {},
      );
  }

  destroy() {
    this.gone = true;
    this.cm?.off("vim-mode-change", this.onMode);
    this.cancel();
  }
}

function accept(view: EditorView, word: boolean): boolean {
  const g = view.state.field(ghostField);
  if (!g || !modeOk(view) || !view.state.selection.main.empty || inSnippet(view.state)) {
    return false;
  }
  const take = word ? (/^\s*(?:[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]+)/u.exec(g.text)?.[0] ?? g.text) : g.text;
  const rest = g.text.slice(take.length);
  view.dispatch({
    changes: { from: g.at, insert: take },
    selection: { anchor: g.at + take.length },
    effects: setGhost.of(rest ? { at: g.at + take.length, text: rest } : null),
    userEvent: "input.ghost",
  });
  view.state
    .facet(ghostSource)()
    ?.accepted?.(take, !rest && !g.cut);
  return true;
}

const hasGhost = (s: EditorState) => !!s.field(ghostField, false);

export function ghost(opts: GhostOptions = {}): Extension {
  const o: Required<GhostOptions> = {
    provider: opts.provider ?? (() => current),
    enabled: opts.enabled ?? (() => settings().ghost.enabled),
    delayMs: opts.delayMs ?? (() => settings().ghost.delayMs),
  };
  return [
    ghostField,
    ViewPlugin.define((view) => new Asker(view, o)),
    // Only while a suggestion shows: otherwise Tab stays with snippets, the completion list and indenting.
    Prec.highest(
      keymap.of([
        { key: "Tab", run: (v) => accept(v, false) },
        { key: "Mod-ArrowRight", run: (v) => accept(v, true) },
        {
          key: "Escape",
          run(v) {
            if (!hasGhost(v.state) || inSnippet(v.state)) {
              return false;
            }
            v.dispatch({ effects: setGhost.of(null) });
            // Vim still has to leave insert mode.
            return !getCM(v);
          },
        },
      ]),
    ),
    EditorView.baseTheme({
      // readable on the glass backgrounds too: the fg-3 grey, not fg-4, and no fading
      ".cm-ghost": { color: "var(--fg-3, #939db0)", whiteSpace: "pre", pointerEvents: "none" },
      // the block sits outside .cm-line, so it takes the line's own side padding
      ".cm-ghost-block": { padding: "0 2px 0 6px" },
      ".cm-ghost-hint": {
        padding: "0 2px 0 6px",
        whiteSpace: "pre",
        color: "var(--fg-4, #7d879a)",
        userSelect: "none",
        pointerEvents: "none",
      },
      // smaller only here: the indent before it must keep the code's tab width
      ".cm-ghost-hint span": { fontSize: "0.85em" },
    }),
  ];
}

import { Prec, StateEffect, StateField, type EditorState, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { completionStatus } from "@codemirror/autocomplete";
import { getCM } from "@replit/codemirror-vim";
import { settings } from "../core/settings";

// Ghost completion: a grey suggestion behind the cursor. Tab takes all of it, Cmd/Ctrl+Right one word, Esc and any
// typing that does not match it drops it. Where the text comes from is a GhostProvider; this file only shows it.

export interface GhostProvider {
  // The text to insert at pos, or null. Must stop when the signal aborts.
  suggest(doc: Text, pos: number, signal: AbortSignal): Promise<string | null>;
}

interface Ghost {
  at: number;
  text: string;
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
    el.className = "cm-ghost";
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

// The first line sits at the cursor; further lines are a block under the cursor's line.
function build(doc: Text, at: number, text: string): DecorationSet {
  const nl = text.indexOf("\n");
  const first = Decoration.widget({ widget: new GhostWidget(nl < 0 ? text : text.slice(0, nl), false), side: 1 }).range(at);
  if (nl < 0) {
    return Decoration.set([first]);
  }
  const rest = Decoration.widget({ widget: new GhostWidget(text.slice(nl + 1), true), block: true, side: 1 }).range(
    doc.lineAt(at).to,
  );
  return Decoration.set([first, rest], true);
}

const setGhost = StateEffect.define<{ at: number; text: string } | null>();

const make = (doc: Text, at: number, text: string): Ghost | null => (text ? { at, text, deco: build(doc, at, text) } : null);

export const ghostField = StateField.define<Ghost | null>({
  create: () => null,
  update(g, tr) {
    for (const e of tr.effects) {
      if (e.is(setGhost)) {
        return e.value && make(tr.newDoc, e.value.at, e.value.text);
      }
    }
    if (!g) {
      return null;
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
      return tr.newSelection.main.head === at && tr.newSelection.ranges.length === 1
        ? make(tr.newDoc, at, g.text.slice(typed.length))
        : null;
    }
    return tr.newSelection.main.head === g.at && tr.newSelection.ranges.length === 1 ? g : null;
  },
  provide: (f) => EditorView.decorations.from(f, (g) => g?.deco ?? Decoration.none),
});

// With Vim, only in insert mode (a view without the Vim plugin is in standard mode).
const modeOk = (view: EditorView) => {
  const cm = getCM(view);
  return !cm || !!(cm.state.vim as { insertMode?: boolean } | undefined)?.insertMode;
};

// shortcut: a canned answer for trying the display, in dev builds only; the real providers come with their own tasks.
const fake: GhostProvider = {
  async suggest(doc, pos) {
    const line = doc.lineAt(pos);
    return line.text.slice(0, pos - line.from).trim() ? "// ghost: Tab takes it, Esc drops it\n// second line" : null;
  },
};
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
  onMode = () => {
    this.cancel();
    this.drop();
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
    if (!u.docChanged) {
      return;
    }
    // Only the user's typing asks: not our own insert (Tab), not an edit from outside, and not while a suggestion lives.
    const typing = u.transactions.some(
      (t) => (t.isUserEvent("input") && !t.isUserEvent("input.ghost")) || t.isUserEvent("delete"),
    );
    if (typing && !u.state.field(ghostField)) {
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
    const provider = this.o.provider();
    const sel = state.selection.main;
    if (!provider || !this.o.enabled() || state.readOnly || !sel.empty || state.selection.ranges.length > 1) {
      return;
    }
    if (view.composing) {
      // a dead key or IME is still open: ask when it is done
      this.timer = setTimeout(() => this.ask(), this.o.delayMs());
      return;
    }
    if (completionStatus(state) === "active" || !modeOk(view)) {
      return;
    }
    const ctl = new AbortController();
    this.ctl = ctl;
    provider.suggest(state.doc, sel.head, ctl.signal).then(
      (text) => {
        // A late answer belongs to a document that has moved on.
        if (ctl.signal.aborted || !text || view.state.doc !== state.doc || view.state.selection.main.head !== sel.head) {
          return;
        }
        if (view.composing || completionStatus(view.state) === "active" || !modeOk(view)) {
          return;
        }
        // With text behind the cursor only the first line shows: the rest of the line would land after the last one.
        const shown = sel.head < state.doc.lineAt(sel.head).to ? text.split("\n")[0] : text;
        if (shown) {
          view.dispatch({ effects: setGhost.of({ at: sel.head, text: shown }) });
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
  if (!g || !modeOk(view)) {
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
            if (!hasGhost(v.state)) {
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
      ".cm-ghost": { color: "var(--fg-4, #7d879a)", opacity: "0.85", whiteSpace: "pre", pointerEvents: "none" },
    }),
  ];
}

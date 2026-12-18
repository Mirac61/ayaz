import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { showPanel, EditorView, type Panel } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { settings } from "../core/settings";
import { scopesAt } from "./vim/structure";

// Breadcrumb: the file's path and the functions and classes around the cursor, on top of the editor, like
// "src › shell › Editors › open". A click on a function jumps to its start. "breadcrumb": false in settings.json.

// scopes kept when there are more; deeper ones are dropped from the outside in
const MAX_SCOPES = 3;
const NAME_MAX = 24;
const SEP = "\u203a";

const ID = "[\\p{L}_$][\\p{L}\\p{N}_$]*";
const GO_FUNC = new RegExp(`^func\\s+(?:\\([^)]*\\)\\s*)?(${ID})`, "u");
const GO_TYPE = new RegExp(`^type\\s+(?:\\(\\s*)?(${ID})`, "u");
const CLASSLIKE = new RegExp(
  `^(?:(?:export|default|abstract|public|private|protected|static|final|sealed|declare)\\s+)*(?:class|interface|enum|struct)\\s+(?!(?:extends|implements)\\b)(${ID})`,
  "u",
);
// the identifier before the "(", with the type parameters of a generic function in between
const BEFORE_PAREN = new RegExp(`(${ID})\\s*(?:<.*>)?\\s*$`, "u");
// the leading decorators and annotations (@Override, @Component({...})) are not the name
const DECORATORS = /^(?:@[\w.$]+(?:\((?:[^()]|\([^()]*\))*\))?\s*)+/;
// the same nodes as CLASS in vim/structure.ts
const CLASS_NODE = /^(TypeDecl|ClassDeclaration|InterfaceDeclaration|EnumDeclaration|ClassSpecifier|StructSpecifier)$/;

// The name in the signature of a scope (its text up to the opening brace). cls says whether the scope is a class
// (true), a function (false) or unknown: a C function returning "struct foo *" is not named foo.
// shortcut: text heuristics; upgrade to the node's name child when a grammar needs it. A grouped Go "type (" is named "type".
// The "(" that opens the parameters: not one inside type parameters like <T extends (a: number) => void>.
function paramsStart(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "<") {
      depth++;
    } else if (c === ">" && text[i - 1] !== "=" && depth > 0) {
      depth--;
    } else if (c === "(" && depth === 0) {
      return i;
    }
  }
  return -1;
}

export function scopeName(signature: string, cls?: boolean): string {
  const text = signature.trim();
  const go = cls === true ? null : GO_FUNC.exec(text);
  if (go) {
    return go[1];
  }
  const paren = paramsStart(text);
  if (cls !== true && paren > 0 && !text.startsWith("type (") && !text.startsWith("type(")) {
    const ident = BEFORE_PAREN.exec(text.slice(0, paren));
    if (ident) {
      return ident[1];
    }
  }
  const m = cls === false ? null : (GO_TYPE.exec(text) ?? CLASSLIKE.exec(text));
  if (m) {
    return m[1];
  }
  const parenFallback = paren;
  const ident = parenFallback > 0 ? BEFORE_PAREN.exec(text.slice(0, parenFallback)) : null;
  if (ident) {
    return ident[1];
  }
  const chars = [...text];
  return chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX).join("")}…` : text;
}

export type Crumb = { name: string; at: number };

const isClass = (state: EditorState, from: number, to: number): boolean => {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.from === from && n.to === to && CLASS_NODE.test(n.name)) {
      return true;
    }
  }
  return false;
};

// The text of a scope from its start up to its opening brace (or its end), on one line. Two scopes that start on
// the same line don't share a name, and a name after decorators or on the next line is still found.
function signature(state: EditorState, from: number, to: number): string {
  const text = state.doc.sliceString(from, Math.min(to, from + 400)).replace(DECORATORS, "");
  const brace = text.indexOf("{");
  return (brace >= 0 ? text.slice(0, brace) : text).replace(/\s+/g, " ").trim();
}

// The named scopes around pos, outermost first, each with the position of its start.
export function crumbs(state: EditorState, pos: number): Crumb[] {
  return scopesAt(state, pos)
    .map((s) => ({ name: scopeName(signature(state, s.from, s.to), isClass(state, s.from, s.to)), at: s.from }))
    .filter((c) => c.name !== "");
}

// "src/shell/editors.ts" → its parts. A virtual buffer (docs://, head://, debug://) or no path has none.
export function pathParts(path: string): string[] {
  return !path || path.includes("://") ? [] : path.split("/").filter(Boolean);
}

// The path up to and including part i: where a click on that part goes.
export const partPath = (parts: string[], i: number): string => parts.slice(0, i + 1).join("/");

export const REVEAL_EVENT = "ayaz:reveal";
export type RevealDetail = { ws?: string; path: string };

function panel(view: EditorView, path: string, ws?: string): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-breadcrumb";
  dom.setAttribute("role", "navigation");
  dom.setAttribute("aria-label", "Breadcrumb");
  // null: nothing rendered yet, so the first render also hides an empty panel
  let shown: string | null = null;

  const render = () => {
    const state = view.state;
    const parts = settings().breadcrumb ? pathParts(path) : [];
    const all = parts.length ? crumbs(state, state.selection.main.head) : [];
    const scopes = all.slice(-MAX_SCOPES);
    // Too much for one line: only the file name and the innermost scopes, after an ellipsis.
    const cut = scopes.length < all.length;
    const shownParts = cut ? parts.slice(-1) : parts;
    const key = [cut, ...shownParts, ...scopes.map((c) => `${c.at}:${c.name}`)].join("\n");
    if (key === shown) {
      return;
    }
    shown = key;
    // a lone file name in the project root only repeats the tab
    dom.style.display = parts.length > 1 || scopes.length ? "" : "none";
    const item = (text: string, cls: string) => {
      const el = document.createElement("span");
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const sep = () => {
      const el = item(SEP, "cm-breadcrumb-sep");
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    const nodes: HTMLElement[] = [];
    const add = (el: HTMLElement) => {
      if (nodes.length) {
        nodes.push(sep());
      }
      nodes.push(el);
    };
    const press = (el: HTMLElement, run: () => void) => {
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      el.onmousedown = (e) => {
        e.preventDefault();
        run();
      };
      el.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          run();
        }
      };
    };
    if (cut) {
      add(item("…", "cm-breadcrumb-path"));
    }
    // every part of the path leads to its folder (or the file) in the tree; external files are not in the workspace
    const external = path.startsWith("/");
    const first = parts.length - shownParts.length;
    shownParts.forEach((p, i) => {
      const el = item(p, external ? "cm-breadcrumb-path" : "cm-breadcrumb-path cm-breadcrumb-link");
      if (!external) {
        const target = partPath(parts, first + i);
        press(el, () => document.dispatchEvent(new CustomEvent<RevealDetail>(REVEAL_EVENT, { detail: { ws, path: target } })));
      }
      add(el);
    });
    for (const c of scopes) {
      const el = item(c.name, "cm-breadcrumb-scope");
      const jump = () => {
        view.dispatch({ selection: { anchor: c.at }, effects: EditorView.scrollIntoView(c.at, { y: "start" }) });
        view.focus();
      };
      press(el, jump);
      add(el);
    }
    dom.replaceChildren(...nodes);
  };

  render();
  return {
    dom,
    top: true,
    // not on scroll: only where the cursor, the text, the parse or the settings (a reconfigure) can change the answer
    update(u) {
      if (
        u.selectionSet ||
        u.docChanged ||
        u.transactions.some((t) => t.reconfigured) ||
        syntaxTree(u.startState) !== syntaxTree(u.state)
      ) {
        render();
      }
    },
  };
}

const theme = EditorView.baseTheme({
  ".cm-breadcrumb": {
    backgroundColor: "var(--bg-2, #19191b)",
    // slim: one text line with a little air
    boxSizing: "border-box",
    height: "27px",
    padding: "0 16px",
    borderBottom: "1px solid var(--edge)",
    whiteSpace: "pre",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--fg-2, #c8c093)",
    fontFamily: "var(--font-mono)",
    // chrome like the tabs and headers beside it: the editor zoom does not scale it
    fontSize: "var(--text-md, 13px)",
    lineHeight: "26px",
  },
  ".cm-breadcrumb-sep": { padding: "0 6px", opacity: "0.6" },
  ".cm-breadcrumb-scope": { color: "var(--fg-1, #dcd7ba)", cursor: "pointer" },
  ".cm-breadcrumb-link": { cursor: "pointer" },
  ".cm-breadcrumb-scope:hover, .cm-breadcrumb-link:hover": { textDecoration: "underline" },
});

// The sticky scroll rows lie below the panels, so this one stands above them.
export const breadcrumb = (path: string, ws?: string): Extension => [showPanel.of((view) => panel(view, path, ws)), theme];

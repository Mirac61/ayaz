import { syntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

// Text objects: af/if (function), ac/ic (class, struct, interface), aa/ia (argument) from the syntax tree,
// i"/a", i'/a' and it/at from the text of the line or the document, ]f/[f (next function) and growing a
// selection by syntax nodes. Node names are those of the grammars we load (Go, JavaScript/TypeScript,
// C/C++, Java, Python, Rust, PHP, Elixir, CSS, Vue/Svelte); a name that isn't in the tables just finds nothing.

export type Kind = "function" | "class" | "argument";
export interface Range {
  from: number;
  to: number;
}

const FUNCTION = new Set([
  "FunctionDecl",
  "MethodDecl",
  "FunctionLiteral", // Go
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunction",
  "MethodDeclaration",
  "ConstructorDeclaration", // JS/TS, Java, PHP
  "FunctionDefinition", // C/C++, Python, PHP
  "LambdaExpression", // C++
  "FunctionItem",
  "ClosureExpression", // Rust
  "FunctionDefinitionCall", // Elixir
]);
const CLASS = new Set([
  "TypeDecl", // Go
  "ClassDeclaration",
  "InterfaceDeclaration",
  "EnumDeclaration", // JS/TS, Java, PHP
  "RecordDeclaration",
  "AnnotationTypeDeclaration", // Java
  "TraitDeclaration", // PHP
  "ClassSpecifier",
  "StructSpecifier",
  "EnumSpecifier",
  "UnionSpecifier", // C/C++
  "NamespaceDefinition", // C/C++, PHP
  "ClassDefinition", // Python
  "StructItem",
  "EnumItem",
  "TraitItem",
  "ImplItem",
  "ModItem", // Rust
  "RuleSet",
  "MediaStatement",
  "KeyframesStatement", // CSS
]);
const BLOCK = new Set(["Block", "CompoundStatement", "ConstructorBody", "Body", "DoBlock"]);
const CLASS_BODY = new Set([
  "ClassBody",
  "InterfaceBody",
  "EnumBody",
  "StructBody",
  "FieldDeclarationList",
  "EnumeratorList",
  "RecordBody",
  "AnnotationTypeBody",
  "Body",
  "DeclarationList",
  "EnumVariantList",
  "DoBlock",
  "Block",
  "CompoundStatement",
]);
const LIST = new Set(["Arguments", "Parameters", "ArgList", "ParamList", "ArgumentList", "ParameterList", "FormalParameters"]);
const NOT_ARGUMENT = new Set(["(", ")", ",", "LineComment", "BlockComment", "Comment"]);

const ELIXIR_MODULE = /^def(?:module|protocol|impl)\b/;

export function isClassNode(state: EditorState, n: SyntaxNode): boolean {
  if (CLASS.has(n.name)) {
    return true;
  }
  return n.name === "KernelCall" && ELIXIR_MODULE.test(state.doc.sliceString(n.from, Math.min(n.to, n.from + 16)));
}

const matchesKind = (state: EditorState, n: SyntaxNode, kind: Kind) =>
  kind === "class" ? isClassNode(state, n) : (kind === "function" ? FUNCTION : LIST).has(n.name);

// The enclosing nodes of pos matching kind, innermost first.
function around(state: EditorState, pos: number, kind: Kind): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (matchesKind(state, n, kind) && n.from <= pos && pos <= n.to) {
      out.push(n);
    }
  }
  return out;
}

// The first node below n named in names, not looking into functions (a class's body, not a method's).
function below(n: SyntaxNode, names: Set<string>): SyntaxNode | null {
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (names.has(c.name)) {
      return c;
    }
    if (FUNCTION.has(c.name)) {
      continue;
    }
    const found = below(c, names);
    if (found) {
      return found;
    }
  }
  return null;
}

// What's inside braces: the lines between them when the braces sit on lines of their own, else the text trimmed.
function inside(state: EditorState, n: SyntaxNode): Range {
  const doc = state.doc;
  let from = n.from + 1,
    to = n.to - 1;
  if (doc.sliceString(n.from, n.from + 1) !== "{") {
    return { from: n.from, to: n.to };
  }
  const open = doc.lineAt(n.from),
    close = doc.lineAt(n.to);
  if (open.number < close.number && open.to === from && /^\s*$/.test(doc.sliceString(close.from, to))) {
    return { from: open.to + 1, to: close.from }; // `dif` leaves "{\n}"
  }
  while (from < to && /\s/.test(doc.sliceString(from, from + 1))) {
    from++;
  }
  while (to > from && /\s/.test(doc.sliceString(to - 1, to))) {
    to--;
  }
  return { from, to };
}

// The text object of kind around pos; count counts outwards (2af is the function around the function).
export function objectRange(state: EditorState, pos: number, kind: Kind, inner: boolean, count = 1): Range | null {
  if (kind === "argument") {
    return argumentRange(state, pos, inner);
  }
  const n = around(state, pos, kind)[count - 1];
  if (!n) {
    return null;
  }
  if (!inner) {
    return { from: n.from, to: n.to };
  }
  const body = kind === "function" ? (n.getChild("Block") ?? below(n, BLOCK)) : below(n, CLASS_BODY);
  if (body) {
    return inside(state, body);
  }
  // An arrow function with an expression for a body: the last child.
  const last = n.lastChild;
  return kind === "function" && last && last !== n.firstChild ? { from: last.from, to: last.to } : null;
}

function argumentRange(state: EditorState, pos: number, inner: boolean): Range | null {
  for (const list of around(state, pos, "argument")) {
    // The children between commas: a TypeScript parameter with a default is three nodes (name, =, value).
    const args: Range[] = [];
    let open: Range | null = null;
    for (let c = list.firstChild; c; c = c.nextSibling) {
      if (c.name === ",") {
        open = null;
      } else if (!NOT_ARGUMENT.has(c.name)) {
        if (open) {
          open.to = c.to;
        } else {
          args.push((open = { from: c.from, to: c.to }));
        }
      }
    }
    if (!args.length) {
      continue;
    }
    // The one under the cursor; on a comma or a space the one before it, before the first one the first.
    let i = args.findIndex((a) => a.from <= pos && pos <= a.to);
    if (i < 0) {
      args.forEach((a, j) => {
        if (a.to < pos) {
          i = j;
        }
      });
    }
    if (i < 0) {
      i = 0;
    }
    const a = args[i];
    if (inner) {
      return { from: a.from, to: a.to };
    }
    if (args[i + 1]) {
      return { from: a.from, to: args[i + 1].from };
    } // with its comma and the space after
    if (i > 0) {
      return { from: args[i - 1].to, to: a.to };
    } // the last one takes the comma before it
    return { from: a.from, to: a.to };
  }
  return null;
}

// Whether the character at i is escaped by an odd number of backslashes.
function escaped(text: string, i: number): boolean {
  let n = 0;
  while (i - 1 - n >= 0 && text[i - 1 - n] === "\\") {
    n++;
  }
  return n % 2 === 1;
}

// The quoted string on the line around pos; a backslash keeps a quote inside it. Vim's i" and a" stay in one line.
export function quoteRange(state: EditorState, pos: number, quote: string, inner: boolean): Range | null {
  const line = state.doc.lineAt(pos),
    text = line.text,
    at = pos - line.from;
  const spans: [number, number][] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== quote || escaped(text, i)) {
      continue;
    }
    let j = i + 1;
    while (j < text.length && (text[j] !== quote || escaped(text, j))) {
      j++;
    }
    if (j === text.length) {
      break; // an unclosed quote opens no string
    }
    spans.push([i, j]);
    i = j;
  }
  // Vim first takes the string the cursor is in or on. Otherwise it looks back for a quote and forward for the
  // next one, so on the space between two strings the pair is the two quotes around it.
  let span = spans.find(([a, b]) => a <= at && at <= b);
  if (!span) {
    let open = -1;
    for (let i = at - 1; i >= 0; i--) {
      if (text[i] === quote && !escaped(text, i)) {
        open = i;
        break;
      }
    }
    if (open < 0) {
      span = spans[0]; // no quote before the cursor: the next string
    } else {
      for (let i = open + 1; i < text.length && !span; i++) {
        if (text[i] === quote && !escaped(text, i)) {
          span = [open, i];
        }
      } // a quote before but none after: no string under the cursor
    }
  }
  if (!span) {
    return null;
  }
  const [a, b] = span;
  if (inner) {
    return { from: line.from + a + 1, to: line.from + b };
  }
  // a" takes the whitespace after the string, or the one before it at the end of the line.
  const after = /^[ \t]*/.exec(text.slice(b + 1))![0].length,
    before = after ? 0 : /[ \t]*$/.exec(text.slice(0, a))![0].length;
  return { from: line.from + a - before, to: line.from + b + 1 + after };
}

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
// The end of the tag that starts at `at`, skipping quoted attribute values (`class="a>b"`); -1 when it never closes.
function tagEnd(text: string, at: number): number {
  let quote = "";
  for (let i = at + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = "";
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    } else if (ch === "<") {
      return -1; // a new tag starts first: broken markup
    }
  }
  return -1;
}

// One copy per document version: the tag scan walks the whole file.
const texts = new WeakMap<Text, string>();
function textOf(state: EditorState): string {
  let text = texts.get(state.doc);
  if (text === undefined) {
    text = state.doc.toString();
    texts.set(state.doc, text);
  }
  return text;
}

// The element around pos: the count-th tag pair from inside out, read from the text, so a broken or unclosed tag
// finds nothing.
export function tagRange(state: EditorState, pos: number, inner: boolean, count = 1): Range | null {
  const text = textOf(state),
    open: { name: string; from: number; to: number }[] = [],
    // Per tag name, the indices of its open tags; a close tag takes the last one without scanning the stack.
    byName = new Map<string, number[]>(),
    pairs: { from: number; openTo: number; closeFrom: number; to: number; size: number }[] = [];
  for (let i = text.indexOf("<"); i >= 0; i = text.indexOf("<", i + 1)) {
    if (text.startsWith("<!--", i)) {
      const comment = text.indexOf("-->", i + 4);
      i = comment < 0 ? text.length : comment + 2;
      continue;
    }
    const end = tagEnd(text, i);
    if (end < 0) {
      continue;
    }
    const body = text.slice(i, end),
      m = /^<(\/?)\s*([A-Za-z][\w:-]*)/.exec(body);
    if (!m) {
      continue; // a doctype, an instruction or a "<" in the text
    }
    const name = m[2].toLowerCase();
    if (m[1]) {
      // A close tag closes the nearest open one of its name; a stray close tag is ignored.
      const stack = byName.get(name),
        j = stack?.pop();
      if (j !== undefined) {
        const tag = open[j];
        // tagEnd is exclusive: the character after ">" is already outside the pair.
        if (tag.from <= pos && pos < end) {
          pairs.push({ from: tag.from, openTo: tag.to, closeFrom: i, to: end, size: end - tag.from });
        }
      }
    } else if (!body.endsWith("/>") && !VOID.has(name)) {
      const stack = byName.get(name) ?? [];
      stack.push(open.length);
      byName.set(name, stack);
      open.push({ name, from: i, to: end });
    }
    i = end - 1; // carry on after this tag
  }
  // Smallest pair first; on equal size the one that starts later is the tag under the cursor (a sibling's <).
  pairs.sort((a, b) => a.size - b.size || b.from - a.from);
  // A count past the outermost pair finds nothing, like Vim's 3it with only two pairs.
  const best = pairs[Math.max(count, 1) - 1];
  if (!best) {
    return null;
  }
  return inner ? { from: best.openTo, to: best.closeFrom } : { from: best.from, to: best.to };
}

// Where the next (forward) or previous function starts, relative to pos; null at the last or first one.
export function functionStart(state: EditorState, pos: number, forward: boolean): number | null {
  let found: number | null = null;
  syntaxTree(state).iterate({
    from: forward ? pos : 0,
    to: forward ? state.doc.length : pos,
    enter(n) {
      if (!FUNCTION.has(n.name)) {
        return;
      }
      const better = found === null || (forward ? n.from < found : n.from > found);
      if (better && (forward ? n.from > pos : n.from < pos)) {
        found = n.from;
      }
    },
  });
  return found;
}

// The smallest syntax node that holds the selection and is bigger than it; null when the selection is the whole tree.
export function growRange(state: EditorState, from: number, to: number): Range | null {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.from <= from && n.to >= to && (n.from < from || n.to > to)) {
      return { from: n.from, to: n.to };
    }
  }
  return null;
}

// The named functions, methods and classes around pos, outermost first, for the sticky header. Anonymous ones
// (function literals, arrow functions) are skipped: their line says nothing about where you are.
const ANONYMOUS = new Set(["FunctionLiteral", "FunctionExpression", "ArrowFunction", "LambdaExpression", "ClosureExpression"]);
export function scopesAt(state: EditorState, pos: number): Range[] {
  const out: Range[] = [];
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if ((FUNCTION.has(n.name) && !ANONYMOUS.has(n.name)) || isClassNode(state, n)) {
      out.unshift({ from: n.from, to: n.to });
    }
  }
  return out;
}

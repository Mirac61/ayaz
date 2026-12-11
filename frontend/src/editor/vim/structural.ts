import { getCM, Vim, type CodeMirror, type Pos as VimPos } from "@replit/codemirror-vim";
import type { EditorView } from "@codemirror/view";
import { LSPPlugin } from "@codemirror/lsp-client";
import { deleteLines } from "./ex";
import { functionStart, growRange, objectRange, quoteRange, tagRange, type Kind, type Range } from "./structure";

// Structural text objects and motions (M55): af/if ac/ic aa/ia, ]f/[f, and + / - to grow and shrink a selection
// by syntax (or by what the language server says through textDocument/selectionRange).

const OBJECTS: [keys: string, kind: Kind][] = [
  ["f", "function"],
  ["c", "class"],
  ["a", "argument"],
];

interface Pos {
  line: number;
  character: number;
}
interface LspRange {
  range: { start: Pos; end: Pos };
  parent?: LspRange;
}

// The next bigger selection: the server's chain if it has one, else the syntax tree's next node.
async function grown(view: EditorView, cur: Range): Promise<Range | null> {
  const plugin = LSPPlugin.get(view);
  if (plugin?.client.connected && plugin.client.serverCapabilities?.selectionRangeProvider) {
    const doc = view.state.doc;
    plugin.client.sync();
    const chain = await plugin.client
      .request<object, LspRange[] | null>("textDocument/selectionRange", {
        textDocument: { uri: plugin.uri },
        positions: [plugin.toPosition(cur.from, doc)],
      })
      .catch(() => null);
    if (view.state.doc === doc) {
      for (let r = chain?.[0]; r; r = r.parent) {
        const from = plugin.fromPosition(r.range.start, doc),
          to = plugin.fromPosition(r.range.end, doc);
        if (from <= cur.from && to >= cur.to && (from < cur.from || to > cur.to)) {
          return { from, to };
        }
      }
    }
  }
  return growRange(view.state, cur.from, cur.to);
}

// What each view's selection was before each step of growing, and the selection the last step made.
const history = new WeakMap<EditorView, { steps: Range[]; last: Range }>();

// Out of visual mode first: Vim keeps its own selection and only follows the editor's when it starts from normal mode.
function select(view: EditorView, r: Range) {
  const cm = getCM(view);
  if (cm?.state.vim?.visualMode) {
    Vim.exitVisualMode(cm as never);
  } // getCM's type is wider than the Vim API's
  view.dispatch({ selection: { anchor: r.from, head: r.to }, scrollIntoView: true }); // that puts Vim in visual mode
}

async function expand(view: EditorView) {
  const { from, to } = view.state.selection.main;
  let h = history.get(view);
  if (!h || h.last.from !== from || h.last.to !== to) {
    h = { steps: [], last: { from, to } };
  }
  const next = await grown(view, { from, to });
  if (!next) {
    return;
  }
  h.steps.push({ from, to });
  h.last = next;
  history.set(view, h);
  select(view, next);
}

function shrink(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const h = history.get(view);
  const back = h?.steps.pop();
  if (!h || !back || h.last.from !== from || h.last.to !== to) {
    return;
  }
  h.last = back;
  select(view, back);
}

export function installStructural() {
  // In visual mode the head is the last character of the range, so one before its end.
  const motionRange = (cm: CodeMirror, vim: { visualMode?: boolean }, r: Range): [VimPos, VimPos] => [
    cm.posFromIndex(r.from),
    cm.posFromIndex(vim.visualMode ? Math.max(r.from, r.to - 1) : r.to),
  ];
  // Text objects: the range comes from the syntax tree.
  Vim.defineMotion("structObject", (cm: CodeMirror, head, args, vim) => {
    const state = cm.cm6!.state;
    const kind = (args as unknown as { kind: Kind }).kind;
    const r = objectRange(state, cm.indexFromPos(head), kind, !!args.textObjectInner, args.repeat);
    return r && motionRange(cm, vim, r);
  });
  for (const [key, kind] of OBJECTS) {
    for (const context of ["operatorPending", "visual"] as const) {
      Vim.mapCommand(`a${key}`, "motion", "structObject", { kind }, { context });
      Vim.mapCommand(`i${key}`, "motion", "structObject", { kind, textObjectInner: true }, { context });
    }
  }

  // The library's i" / a" keep the space after the string and have no tag objects; these read the text instead.
  Vim.defineMotion("plainObject", (cm: CodeMirror, head, args, vim) => {
    const a = args as unknown as { quote?: string; tag?: boolean; textObjectInner?: boolean };
    const state = cm.cm6!.state,
      pos = cm.indexFromPos(head),
      count = Math.max(args.repeat ?? 1, 1);
    const r = a.tag ? tagRange(state, pos, !!a.textObjectInner, count) : quoteRange(state, pos, a.quote!, !!a.textObjectInner);
    return r && motionRange(cm, vim, r);
  });
  const PLAIN: [keys: string, args: object][] = [
    ['i"', { quote: '"', textObjectInner: true }],
    ['a"', { quote: '"' }],
    ["i'", { quote: "'", textObjectInner: true }],
    ["a'", { quote: "'" }],
    ["it", { tag: true, textObjectInner: true }],
    ["at", { tag: true }],
  ];
  for (const [keys, args] of PLAIN) {
    for (const context of ["operatorPending", "visual"] as const) {
      Vim.unmap(keys, context);
      Vim.mapCommand(keys, "motion", "plainObject", args, { context });
    }
  }

  // d} and dG delete whole lines to a blank line or the end of the file. The library's exclusive motion leaves
  // an empty line behind, and a linewise range cannot start above the cursor line, so the delete runs here.
  // A motion that deletes and then returns null, so the operator has nothing left to do. The register, which the
  // operator would have filled, is filled here: without it "ad} would delete and "ap would paste something old.
  // Change and yank keep the library's characterwise paragraph endpoint; only delete takes whole lines.
  Vim.defineMotion("linewiseEnd", (cm, head, args, _vim, input) => {
    const view = cm.cm6!,
      doc = view.state.doc,
      at = head.line,
      repeat = Math.max((args as { repeat?: number }).repeat ?? 1, 1),
      toEnd = !!(args as { toEnd?: boolean }).toEnd;
    // The line the motion ends on: the counted line or the last one for G, the paragraph break for }.
    let target: number;
    if (toEnd) {
      target = (args as { repeatIsExplicit?: boolean }).repeatIsExplicit ? Math.min(repeat, doc.lines) - 1 : doc.lines - 1;
    } else {
      // Like the library's paragraph motion: a paragraph ends before an empty line, and the scan first crosses
      // a run of empty lines at the cursor. Whitespace-only lines are text, not a boundary.
      const empty = (line: number) => line >= doc.lines || doc.line(line + 1).text === "";
      let line = at;
      for (let left = repeat; left > 0; line++) {
        if (!empty(line) && empty(line + 1)) {
          left--;
        }
        if (line + 1 >= doc.lines) {
          line = doc.lines;
          break;
        }
      }
      target = Math.min(line, doc.lines);
    }
    let first = at,
      last = target;
    if (toEnd && target < at) {
      // A count above the cursor deletes upwards.
      first = target;
      last = at;
    } else if (!toEnd) {
      last = Math.max(Math.min(target, doc.lines) - 1, at);
    }
    if (input.operator === "delete") {
      // The lines as the register keeps them: without the line break that belongs to the line before (the last
      // line of the file has none after it), and pushText adds the linewise line break.
      const to = last === doc.lines - 1 ? doc.length : doc.line(last + 2).from;
      const text = doc.sliceString(doc.line(first + 1).from, to);
      // A read-only snapshot deletes nothing, and Vim leaves the register alone then; an empty range has nothing to keep.
      if (text && !view.state.readOnly) {
        Vim.getRegisterController().pushText(input.registerName, "delete", text, true);
      }
      deleteLines(view, [first, last]);
      return null;
    }
    // Change and yank end at the original target, not at the normalized delete bounds. A characterwise
    // paragraph motion that ends in column 0 ends at the end of the previous line, like Vim's exclusive rule
    // (the operator does not adjust this itself).
    if (!toEnd) {
      const boundary = Math.min(target, doc.lines);
      return cm.posFromIndex(boundary >= doc.lines ? doc.length : Math.max(doc.line(boundary + 1).from - 1, at));
    }
    const line = doc.line(Math.min(target, doc.lines - 1) + 1);
    return cm.posFromIndex(line.from + /^[ \t]*/.exec(line.text)![0].length);
  });
  Vim.mapCommand("}", "motion", "linewiseEnd", {}, { context: "operatorPending" });
  // G stays linewise for change and yank too: y1G takes whole lines, like Vim.
  Vim.mapCommand(
    "G",
    "motion",
    "linewiseEnd",
    { toEnd: true, explicitRepeat: true, linewise: true },
    { context: "operatorPending" },
  );

  Vim.defineMotion("functionJump", (cm: CodeMirror, head, args) => {
    const at = functionStart(cm.cm6!.state, cm.indexFromPos(head), !!args.forward);
    return at === null ? null : cm.posFromIndex(at);
  });
  Vim.mapCommand("]f", "motion", "functionJump", { forward: true, toJumplist: true }, {});
  Vim.mapCommand("[f", "motion", "functionJump", { forward: false, toJumplist: true }, {});

  Vim.defineAction("expandSelection", (cm: CodeMirror) => void expand(cm.cm6!));
  Vim.defineAction("shrinkSelection", (cm: CodeMirror) => shrink(cm.cm6!));
  Vim.mapCommand("+", "action", "expandSelection", {}, { context: "normal" });
  Vim.mapCommand("+", "action", "expandSelection", {}, { context: "visual" });
  Vim.mapCommand("-", "action", "shrinkSelection", {}, { context: "visual" });
}

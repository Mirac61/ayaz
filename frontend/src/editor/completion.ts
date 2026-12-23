import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { LSPPlugin } from "@codemirror/lsp-client";
import { insertSnippet } from "./snippets";

// Completion from the language server. lsp-client has its own source, but it drops additionalTextEdits (the import
// that goes with `fmt.Println` typed before `import "fmt"`) and never resolves an item, so this one is ours: the
// same request and the same snippets ($1, ${1:name}), plus the extra edits, taken from the item or from
// completionItem/resolve for servers that send them only on demand.

interface Pos {
  line: number;
  character: number;
}
interface TextEdit {
  range: { start: Pos; end: Pos };
  newText: string;
}
interface Item {
  label: string;
  kind?: number;
  detail?: string;
  sortText?: string;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: TextEdit | { newText: string; insert: TextEdit["range"] };
  textEditText?: string;
  commitCharacters?: string[];
  documentation?: string | { kind: "markdown" | "plaintext"; value: string };
  additionalTextEdits?: TextEdit[];
}
interface Result {
  items: Item[];
  isIncomplete?: boolean;
  itemDefaults?: {
    commitCharacters?: string[];
    editRange?: TextEdit["range"] | { insert: TextEdit["range"] };
    insertTextFormat?: number;
  };
}

const KIND: Record<number, string> = {
  1: "text",
  2: "method",
  3: "function",
  4: "class",
  5: "property",
  6: "variable",
  7: "class",
  8: "interface",
  9: "namespace",
  10: "property",
  11: "keyword",
  12: "constant",
  13: "enum",
  14: "keyword",
  15: "text",
  16: "constant",
  17: "text",
  18: "class",
  19: "namespace",
  20: "enum",
  21: "constant",
  22: "class",
  23: "keyword",
  24: "keyword",
  25: "type",
};

const textOf = (i: Item) =>
  (i.textEdit && "newText" in i.textEdit ? i.textEdit.newText : "") || i.textEditText || i.insertText || i.label;

type Range = TextEdit["range"];
const rangeOf = (edit: Range | TextEdit | { insert: Range } | undefined): Range | undefined =>
  !edit ? undefined : "insert" in edit ? edit.insert : "range" in edit ? edit.range : edit;

// A range of the request's line as document offsets.
function offsets(cx: CompletionContext, range: Range): { from: number; to: number } {
  const line = cx.state.doc.lineAt(cx.pos);
  return { from: line.from + range.start.character, to: line.from + range.end.character };
}

// The range the list replaces (the word being typed), from the defaults or the first item's edit.
function replaced(cx: CompletionContext, r: Result): { from: number; to: number } {
  const range = rangeOf(r.itemDefaults?.editRange ?? r.items[0]?.textEdit);
  return range ? offsets(cx, range) : (cx.state.wordAt(cx.pos) ?? { from: cx.pos, to: cx.pos });
}

// The extra edits of a resolved item, which arrive after the pick is already in the text: the user may have typed,
// taken a ghost or switched files since. Only the edits go in, without a selection, so the cursor just maps along.
function resolveExtra(plugin: LSPPlugin, item: Item, view: EditorView) {
  const { client, uri } = plugin;
  client.sync(); // the server answers against this text, and the mapping starts from it
  const doc = view.state.doc;
  void client
    .withMapping(async (mapping) => {
      const { additionalTextEdits: extra } = await client.request<Item, Item>("completionItem/resolve", item);
      // closed, another file, or a server restart
      if (!extra?.length || LSPPlugin.get(view) !== plugin) {
        return;
      }
      const changes = [];
      for (const e of extra) {
        const start = plugin.fromPosition(e.range.start, doc),
          end = plugin.fromPosition(e.range.end, doc);
        const from = mapping.mapPosition(uri, e.range.start, start === end ? -1 : 1);
        const to = start === end ? from : mapping.mapPosition(uri, e.range.end, -1);
        // the text the edit would replace has changed meanwhile: leave it alone
        if (to < from || view.state.sliceDoc(from, to) !== doc.sliceString(start, end)) {
          return;
        }
        changes.push({ from, to, insert: e.newText });
      }
      view.dispatch({ changes, userEvent: "input.complete" });
    })
    // no resolve, no import: the pick itself is in the text already
    .catch(() => {});
}

// Applies the item: extra edits it came with first (they lie elsewhere, usually the import block), then the text at
// the replaced range, mapped through them. It never waits: `from` and `to` are only right for the text as it is now.
function apply(plugin: LSPPlugin, item: Item, view: EditorView, completion: Completion, from: number, to: number) {
  const extra = item.additionalTextEdits;
  if (extra === undefined && plugin.client.serverCapabilities?.completionProvider?.resolveProvider) {
    resolveExtra(plugin, item, view);
  }
  const text = textOf(item);
  if (extra?.length) {
    const changes = view.state.changes(
      extra.map((e) => ({
        from: plugin.fromPosition(e.range.start),
        to: plugin.fromPosition(e.range.end),
        insert: e.newText,
      })),
    );
    view.dispatch({ changes, userEvent: "input.complete" });
    from = changes.mapPos(from, -1);
    to = changes.mapPos(to, 1);
  }
  if (item.insertTextFormat === 2) {
    insertSnippet(view, text.replace(/\$(\d+)/g, "${$1}"), completion, from, to);
  } else {
    // state.toText: a CRLF in the item counts as one character in the document
    const selection = { anchor: from + view.state.toText(text).length };
    view.dispatch({ changes: { from, to, insert: text }, selection, userEvent: "input.complete" });
  }
}

// A letter that isn't one of the server's trigger characters is "invoked" (1), not "trigger character" (2):
// TypeScript 7 fails the request on an unknown trigger character.
export const completionContext = (typed: string, triggers: string[] = []) =>
  triggers.includes(typed) ? { triggerKind: 2, triggerCharacter: typed } : { triggerKind: 1 };

async function source(cx: CompletionContext): Promise<CompletionResult | null> {
  const plugin = cx.view && LSPPlugin.get(cx.view);
  const caps = plugin?.client.serverCapabilities;
  if (!plugin || (caps && !caps.completionProvider)) {
    return null;
  }
  let triggerCharacter = "";
  if (!cx.explicit) {
    triggerCharacter = cx.state.sliceDoc(cx.pos - 1, cx.pos);
    const triggers = plugin.client.serverCapabilities?.completionProvider?.triggerCharacters;
    if (!/[a-zA-Z_]/.test(triggerCharacter) && !triggers?.includes(triggerCharacter)) {
      return null;
    }
  }
  plugin.client.sync();
  const params = {
    position: plugin.toPosition(cx.pos),
    textDocument: { uri: plugin.uri },
    context: completionContext(triggerCharacter, plugin.client.serverCapabilities?.completionProvider?.triggerCharacters),
  };
  cx.addEventListener("abort", () => plugin.client.cancelRequest(params));
  let res: Result | Item[] | null;
  try {
    res = await plugin.client.request<object, Result | Item[] | null>("textDocument/completion", params);
  } catch (e) {
    if ((e as { code?: number } | null)?.code === -32800) {
      return null;
    } // cancelled
    throw e;
  }
  if (!res) {
    return null;
  }
  const result = Array.isArray(res) ? { items: res } : { ...res };
  // marksman offers every file again as a path from the root, which Ayaz can't follow; mdlinks.ts has the relative one.
  if (plugin.uri.endsWith(".md")) {
    result.items = result.items.filter((i) => !textOf(i).startsWith("/"));
  }
  const { from, to } = replaced(cx, result);
  const defaults = result.itemDefaults?.commitCharacters;
  return {
    from,
    to,
    options: result.items.map((item): Completion => {
      const snippetItem = (item.insertTextFormat ?? result.itemDefaults?.insertTextFormat) === 2;
      const label = snippetItem ? item.label : textOf(item);
      const option: Completion = { label, type: item.kind ? KIND[item.kind] : undefined };
      if (item.commitCharacters && item.commitCharacters !== defaults) {
        option.commitCharacters = item.commitCharacters;
      }
      if (item.detail) {
        option.detail = item.detail;
      }
      // An unimported package spelled like the typed word beat the local name the server put first, and Enter added
      // the import. Below any prefix match (-100 in CodeMirror), above everything fuzzier.
      if (item.additionalTextEdits?.length) {
        option.boost = -101;
      }
      if (item.sortText) {
        option.sortText = item.sortText;
      }
      if (item.documentation) {
        const doc = item.documentation;
        option.info = () => {
          const el = document.createElement("div");
          el.className = "cm-lsp-documentation cm-lsp-completion-documentation";
          el.innerHTML = plugin.docToHTML(doc);
          return el;
        };
      }
      const wanted = { ...item, insertTextFormat: snippetItem ? 2 : item.insertTextFormat };
      // an item may replace more or less than the list's shared range
      const range = rangeOf(item.textEdit);
      const own = range ? offsets(cx, range) : { from, to };
      option.apply = (view, c, f, t) => apply(plugin, wanted, view, c, f + own.from - from, t + own.to - to);
      return option;
    }),
    commitCharacters: defaults,
    validFor: /^\w*$/,
    map: (r, changes) => ({ ...r, from: changes.mapPos(r.from) }),
  };
}

export const lspCompletion: Extension = [autocompletion(), EditorState.languageData.of(() => [{ autocomplete: source }])];

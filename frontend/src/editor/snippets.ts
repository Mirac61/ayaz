import {
  autocompletion,
  insertBracket,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { snippetsFor } from "../core/snippets";

// closeBrackets only types over a closer it inserted itself, so `call(|)` from a snippet became `call())`. Its mark
// is not exported; insertBracket on a blank stand-in document yields the same effect for any position.
const typedOver = (at: number) =>
  insertBracket(EditorState.create({ doc: " ".repeat(at - 1), selection: { anchor: at - 1 } }), "(")!.effects;

export function insertSnippet(view: EditorView, template: string, completion: Completion | null, from: number, to: number) {
  snippet(template)(view, completion as Completion, from, to);
  const { doc, selection } = view.state;
  const cursor = selection.main.from;
  const line = doc.lineAt(cursor);
  const effects = [...line.text.slice(cursor - line.from)].flatMap((c, i) => (")]}".includes(c) ? typedOver(cursor + i) : []));
  view.dispatch({ effects });
}

// The user's snippets (snippets.json) in the completion list of files with that extension. The list is read when
// completion starts, so a saved snippets.json applies without reopening anything.
export function snippetCompletion(ext: string): Extension {
  // One source function for the state's lifetime: autocompletion tells sources apart by identity.
  const autocomplete = (cx: CompletionContext): CompletionResult | null => {
    const word = cx.matchBefore(/[\w-]+/);
    const list = snippetsFor(ext);
    if (!list.length || (!word && !cx.explicit)) {
      return null;
    }
    return {
      from: word ? word.from : cx.pos,
      options: list.map((s) => ({
        label: s.prefix,
        detail: s.description,
        type: "text",
        boost: 50, // the user's own go above the server's
        apply: (view, _c, from, to) => insertSnippet(view, s.body, null, from, to),
      })),
      validFor: /^[\w-]*$/,
    };
  };
  const data = [{ autocomplete }];
  return [autocompletion(), EditorState.languageData.of(() => data)];
}

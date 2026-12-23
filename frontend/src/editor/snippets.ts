import {
  autocompletion,
  insertBracket,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, type Extension, type Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { snippetsFor } from "../core/snippets";

// closeBrackets only types over a closer it inserted itself, so `call(|)` from a snippet became `call())`. Its mark
// is not exported; insertBracket on a blank stand-in document yields the same effect for any position.
const typedOver = (doc: Text, at: number) =>
  insertBracket(EditorState.create({ doc: doc.slice(0, at - 1), selection: { anchor: at - 1 } }), "(")!.effects;

export function insertSnippet(view: EditorView, template: string, completion: Completion, from: number, to: number) {
  // what stood behind the replaced range is not the snippet's
  const kept = view.state.doc.length - to;
  // with the completion it counts as input: the ghost asks after it, Tab then takes that
  snippet(template)(view, completion, from, to);
  const { doc, selection } = view.state;
  const cursor = selection.main.from;
  const end = Math.min(doc.lineAt(cursor).to, doc.length - kept);
  // a closer at 0 has no opener before it
  const effects = [...doc.sliceString(cursor, end)].flatMap((c, i) =>
    ")]}".includes(c) && cursor + i > 0 ? typedOver(doc, cursor + i) : [],
  );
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
        apply: (view, c, from, to) => insertSnippet(view, s.body, c, from, to),
      })),
      validFor: /^[\w-]*$/,
    };
  };
  const data = [{ autocomplete }];
  return [autocompletion(), EditorState.languageData.of(() => data)];
}

import { afterEach, expect, test } from "vitest";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { userEvent } from "vitest/browser";
import { acceptCompletion, completionStatus, hasNextSnippetField, startCompletion } from "@codemirror/autocomplete";
import { LSPClient, type Transport } from "@codemirror/lsp-client";
import { editorExtensions } from "../editor";
import { setVim } from "../../core/settings";
import { ghost } from "../ghost";
import { loadSnippets, snippetsError } from "../../core/snippets";
import { snippetCompletion } from "../snippets";
import { CAPABILITIES, clientExtensions } from "../lsp";

let view: EditorView | null = null;
let held: (() => void)[] = [];
afterEach(() => {
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
  setVim(true);
});

const range = (l1: number, c1: number, l2: number, c2: number) => ({
  start: { line: l1, character: c1 },
  end: { line: l2, character: c2 },
});

// A server with the completion items the test passes, optionally with a resolve step. `hold` keeps the resolve reply
// back until release() is called, like a slow server.
async function mount(
  doc: string,
  item: object | object[],
  resolved?: object,
  at = doc.length,
  hold = false,
  extra: Extension = [],
) {
  setVim(false);
  held = [];
  const handlers = new Set<(m: string) => void>();
  const reply = (o: object) => queueMicrotask(() => handlers.forEach((h) => h(JSON.stringify({ jsonrpc: "2.0", ...o }))));
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === "initialize") {
        const completionProvider = { resolveProvider: !!resolved };
        reply({ id: m.id, result: { capabilities: { textDocumentSync: 1, completionProvider } } });
      } else if (m.method === "textDocument/completion") {
        reply({ id: m.id, result: [item].flat() });
      } else if (m.method === "completionItem/resolve") {
        const answer = () => reply({ id: m.id, result: resolved });
        if (hold) {
          held.push(answer);
        } else {
          answer();
        }
      }
    },
    subscribe: (h) => void handlers.add(h),
    unsubscribe: (h) => void handlers.delete(h),
  };
  const client = new LSPClient({
    rootUri: "file:///r",
    extensions: [...clientExtensions(), { clientCapabilities: CAPABILITIES }],
  }).connect(transport);
  await client.initializing;
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc,
      selection: { anchor: at },
      extensions: [extra, editorExtensions(), client.plugin("file:///r/a.go", "go")],
    }),
  });
  view.focus();
  startCompletion(view);
  await expect.poll(() => completionStatus(view!.state)).toBe("active");
  await new Promise((r) => setTimeout(r, 120)); // an accept right after the popup opens is ignored (interactionDelay)
  return view;
}

const SRC = "package main\n\nfunc f() {\n\tfmt.Pri";
const IMPORT = { range: range(1, 0, 1, 0), newText: 'import "fmt"\n' };

test("a completion's additionalTextEdits go in with it: the import comes with fmt.Println", async () => {
  const v = await mount(SRC, {
    label: "Println",
    insertText: "Println",
    additionalTextEdits: [IMPORT],
    textEdit: { range: range(3, 5, 3, 8), newText: "Println" },
  });
  expect(acceptCompletion(v)).toBe(true);
  expect(v.state.doc.toString()).toBe('package main\nimport "fmt"\n\nfunc f() {\n\tfmt.Println');
  expect(v.state.selection.main.head).toBe(v.state.doc.length);
});

test("an item without them is resolved when the server can", async () => {
  const v = await mount(
    SRC,
    { label: "Println", textEdit: { range: range(3, 5, 3, 8), newText: "Println" } },
    { label: "Println", additionalTextEdits: [IMPORT] },
  );
  acceptCompletion(v);
  await expect.poll(() => v.state.doc.toString()).toBe('package main\nimport "fmt"\n\nfunc f() {\n\tfmt.Println');
});

test("a snippet inserts its text with tab stops, and the extra edits still apply", async () => {
  const v = await mount(SRC, {
    label: "Printf",
    insertTextFormat: 2,
    textEdit: { range: range(3, 5, 3, 8), newText: "Printf(${1:format}, $2)$0" },
    additionalTextEdits: [IMPORT],
  });
  acceptCompletion(v);
  expect(v.state.doc.toString()).toBe('package main\nimport "fmt"\n\nfunc f() {\n\tfmt.Printf(format, )');
  expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe("format"); // first stop selected
});

test("a plain item replaces the typed word and nothing else changes", async () => {
  const v = await mount("x := fo", { label: "foo", textEdit: { range: range(0, 5, 0, 7), newText: "foo" } });
  acceptCompletion(v);
  expect(v.state.doc.toString()).toBe("x := foo");
});

test("snippets.json: a snippet shows up in the list and inserts with its tab stops; a new file applies at once", async () => {
  const body = '["if err != nil {", "\\treturn ${1:err}", "}", "$0"]';
  loadSnippets(`{ "go": { "iferr": { "prefix": "iferr", "body": ${body}, "description": "return it" } } }`);
  expect(snippetsError()).toBe("");
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "func f() {\n\tife",
      selection: { anchor: 15 },
      extensions: [editorExtensions(), snippetCompletion("go")],
    }),
  });
  view.focus();
  startCompletion(view);
  await expect.poll(() => completionStatus(view!.state)).toBe("active");
  await new Promise((r) => setTimeout(r, 120));
  acceptCompletion(view);
  // the body's tab becomes the editor's indent unit (two spaces in this test)
  expect(view.state.doc.toString()).toBe("func f() {\n\tif err != nil {\n\t  return err\n\t}\n\t"); // $0 sits on its own line
  expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("err");

  loadSnippets("{}"); // saved without it: the next completion has nothing
  view.dispatch({ changes: { from: view.state.doc.length, insert: "ife" }, selection: { anchor: view.state.doc.length + 3 } });
  startCompletion(view);
  await new Promise((r) => setTimeout(r, 200));
  expect(completionStatus(view.state)).toBe(null);
  loadSnippets("");
});

// The item is not complete yet: the import only comes with completionItem/resolve, and that reply is slow.
const PRINTLN = { label: "Println", textEdit: { range: range(3, 5, 3, 8), newText: "Println" } };
const BODY = "package main\n\nfunc f() {\n\tfmt.Pri";
const DONE = 'package main\nimport "fmt"\n\nfunc f() {\n\tfmt.Println';
const cursorAfter = (v: EditorView, text: string) =>
  v.state.selection.main.head === v.state.doc.toString().indexOf(text) + text.length;
// the reply travels through a queued microtask and a promise chain
const replied = async () => {
  // the request leaves a microtask after the accept
  await expect.poll(() => held.length).toBeGreaterThan(0);
  held.splice(0).forEach((f) => f());
  await new Promise((r) => setTimeout(r, 30));
};
const slow = (item: object = PRINTLN, doc = BODY, at = doc.length, extra: Extension = []) =>
  mount(doc, item, { label: "Println", additionalTextEdits: [IMPORT] }, at, true, extra);

test("the pick is in the text at once, a slow resolve only adds the import", async () => {
  const v = await slow();
  acceptCompletion(v);
  expect(v.state.doc.toString()).toBe(BODY + "ntln");
  await replied();
  expect(v.state.doc.toString()).toBe(DONE);
  expect(v.state.selection.main.head).toBe(v.state.doc.length);
});

test("typing before the resolve reply arrives keeps the text and the cursor", async () => {
  const v = await slow();
  acceptCompletion(v);
  await userEvent.keyboard("(1");
  await replied();
  expect(v.state.doc.toString()).toBe(DONE + "(1)");
  expect(cursorAfter(v, "(1")).toBe(true);
});

test("a late reply does not eat the bracket and the lines below", async () => {
  const doc = "package main\n\nfunc f() {\n\tfoo(fmt.Pri)\n}\n";
  const at = doc.indexOf("Pri") + 3;
  const v = await slow({ label: "Println", textEdit: { range: range(3, 9, 3, 12), newText: "Println" } }, doc, at);
  acceptCompletion(v);
  await userEvent.keyboard("{Backspace}");
  await replied();
  expect(v.state.doc.toString()).toBe('package main\nimport "fmt"\n\nfunc f() {\n\tfoo(fmt.Printl)\n}\n');
  expect(cursorAfter(v, "Printl")).toBe(true);
});

test("a second Enter before the reply does not insert twice", async () => {
  const v = await slow();
  acceptCompletion(v);
  expect(acceptCompletion(v)).toBe(false);
  await replied();
  expect(v.state.doc.toString()).toBe(DONE);
});

// The real ghost extension: it asks right after the pick (editorExtensions' own ghost stays off by settings).
// It answers once: a suggestion that gets dropped does not come back by asking again.
const ghosted = () => {
  let answers = 0;
  return ghost({
    provider: () => ({ suggest: async () => (answers++ ? null : '("hi")') }),
    enabled: () => true,
    delayMs: () => 0,
  });
};
const ghostShown = (v: EditorView) => () => v.dom.querySelector(".cm-ghost")?.textContent;

test("a ghost taken before the reply arrives keeps the cursor at its end", async () => {
  const v = await slow(PRINTLN, BODY, BODY.length, ghosted());
  acceptCompletion(v);
  await expect.poll(ghostShown(v)).toBe('("hi")');
  await userEvent.keyboard("{Tab}");
  await replied();
  expect(v.state.doc.toString()).toBe(DONE + '("hi")');
  expect(v.state.selection.main.head).toBe(v.state.doc.length);
});

test("a late import keeps the ghost that is already showing", async () => {
  const v = await slow(PRINTLN, BODY, BODY.length, ghosted());
  acceptCompletion(v);
  await expect.poll(ghostShown(v)).toBe('("hi")');
  await replied();
  expect(ghostShown(v)()).toBe('("hi")');
  await userEvent.keyboard("{Tab}");
  expect(v.state.doc.toString()).toBe(DONE + '("hi")');
  expect(v.state.selection.main.head).toBe(v.state.doc.length);
});

test("a late import leaves the snippet's placeholders and tab stops alone", async () => {
  const snip = {
    label: "Printf",
    insertTextFormat: 2,
    textEdit: { range: range(3, 5, 3, 8), newText: "Printf(${1:format}, $2)$0" },
  };
  const v = await slow(snip);
  acceptCompletion(v);
  await replied();
  const sel = () => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to);
  expect(sel()).toBe("format");
  expect(hasNextSnippetField(v.state)).toBe(true);
  await userEvent.keyboard('"x"{Tab}y');
  expect(v.state.doc.toString()).toBe('package main\nimport "fmt"\n\nfunc f() {\n\tfmt.Printf("x", y)');
});

test("an item with its own range replaces that range, not the first item's", async () => {
  const doc = "x := a.fo)";
  const v = await mount(
    doc,
    [
      { label: "foa", sortText: "a", textEdit: { range: range(0, 7, 0, 9), newText: "foa" } },
      // replaces the dot too (`a.fob` -> `a?.fob`)
      { label: "fob", sortText: "b", textEdit: { range: range(0, 6, 0, 9), newText: "?.fob" } },
    ],
    undefined,
    9,
  );
  await userEvent.keyboard("{ArrowDown}");
  acceptCompletion(v);
  expect(v.state.doc.toString()).toBe("x := a?.fob)");
});

test("typing the closing paren of a picked call goes over it instead of doubling it", async () => {
  const v = await mount("x := hel", {
    label: "helper",
    insertTextFormat: 2,
    textEdit: { range: range(0, 5, 0, 8), newText: "helper($0)" },
  });
  acceptCompletion(v);
  await userEvent.keyboard("len(a)");
  await userEvent.keyboard(")");
  expect(v.state.doc.toString()).toBe("x := helper(len(a))");
  expect(v.state.selection.main.head).toBe(v.state.doc.length);
});

test("the same with placeholders, and for a user's snippet", async () => {
  loadSnippets('{ "go": { "call": { "prefix": "call", "body": "call(${1:arg})$0" } } }');
  setVim(false);
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: "cal",
      selection: { anchor: 3 },
      extensions: [editorExtensions(), snippetCompletion("go")],
    }),
  });
  view.focus();
  startCompletion(view);
  await expect.poll(() => completionStatus(view!.state)).toBe("active");
  await new Promise((r) => setTimeout(r, 120));
  acceptCompletion(view);
  await userEvent.keyboard("x)");
  expect(view.state.doc.toString()).toBe("call(x)");
  expect(view.state.selection.main.head).toBe(view.state.doc.length);
  loadSnippets("");
});

test("a closer that stood there before the pick is not typed over", async () => {
  const v = await mount(
    "x := [hel]",
    { label: "helper", insertTextFormat: 2, textEdit: { range: range(0, 6, 0, 9), newText: "helper($0)" } },
    undefined,
    9,
  );
  acceptCompletion(v);
  await userEvent.keyboard(")]");
  expect(v.state.doc.toString()).toBe("x := [helper()]]");
});

test("picking a call is followed by a ghost, so Tab takes that instead of indenting", async () => {
  const v = await mount(
    "x := hel",
    { label: "helper", insertTextFormat: 2, textEdit: { range: range(0, 5, 0, 8), newText: "helper($0)" } },
    undefined,
    8,
    false,
    ghosted(),
  );
  acceptCompletion(v);
  await expect.poll(ghostShown(v)).toBe('("hi")');
});

test("an item that would add an import does not outrank a local one", async () => {
  const at = (newText: string) => ({ range: range(3, 1, 3, 5), newText });
  const v = await mount("package main\n\nfunc f() {\n\thelp", [
    { label: "help", sortText: "1", textEdit: at("help"), additionalTextEdits: [IMPORT] },
    { label: "helper", sortText: "0", textEdit: at("helper") },
  ]);
  acceptCompletion(v);
  expect(v.state.doc.toString()).toBe("package main\n\nfunc f() {\n\thelper");
});

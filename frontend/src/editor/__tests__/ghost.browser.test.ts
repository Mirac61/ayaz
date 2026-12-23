import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import {
  autocompletion,
  completionStatus,
  hasNextSnippetField,
  hasPrevSnippetField,
  snippet,
  startCompletion,
} from "@codemirror/autocomplete";
import { setVim } from "../../core/settings";
import { editorExtensions, vimExtensions } from "../editor";
import { ghost, ghostField, ghostSource, setGhostProvider, type GhostProvider } from "../ghost";

let view: EditorView | null = null;
afterEach(() => {
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
  setGhostProvider(null);
  setVim(true);
});

interface Call {
  pos: number;
  signal: AbortSignal;
  answer(text: string | null): void;
}

// A provider the test answers by hand, so it decides when (and whether) an answer arrives.
function provider() {
  const calls: Call[] = [];
  const p: GhostProvider = {
    suggest: (_doc: Text, pos: number, signal: AbortSignal) =>
      new Promise((resolve) => calls.push({ pos, signal, answer: resolve })),
  };
  return { p, calls };
}

function open(doc: string, p: GhostProvider, extra: import("@codemirror/state").Extension[] = [], delayMs = 0) {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        ...extra,
        ghost({ provider: () => p, enabled: () => true, delayMs: () => delayMs }),
        keymap.of([indentWithTab]),
      ],
    }),
  });
  view.focus();
  return view;
}

const text = () => view!.state.doc.toString();
const ghostText = () => [...view!.dom.querySelectorAll(".cm-ghost")].map((e) => e.textContent);
const hint = () => view!.dom.querySelector(".cm-ghost-hint")?.textContent;
const type = (s: string) => userEvent.keyboard(s);

test("after the pause the suggestion shows grey, and Tab takes it with the cursor at its end", async () => {
  const { p, calls } = provider();
  open("ab", p);
  await type("c");
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].pos).toBe(3);
  calls[0].answer("def");
  await expect.poll(ghostText).toEqual(["def"]);
  expect(hint()).toBe("Tab accept · Esc dismiss");
  expect(text()).toBe("abc");
  await type("{Tab}");
  expect(text()).toBe("abcdef");
  expect(view!.state.selection.main.head).toBe(6);
  expect(ghostText()).toEqual([]);
  // taking a suggestion does not ask for the next one
  await new Promise((r) => setTimeout(r, 50));
  expect(calls.length).toBe(1);
});

test("a multi-line suggestion shows its first line at the cursor and the rest below", async () => {
  const { p, calls } = provider();
  open("a", p);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("1\nline2\nline3");
  await expect.poll(ghostText).toEqual(["1", "line2\nline3"]);
  // the key hint sits above the suggested code
  expect(view!.dom.querySelector(".cm-ghost-hint")?.nextElementSibling?.classList.contains("cm-ghost-block")).toBe(true);
  await type("{Tab}");
  expect(text()).toBe("ab1\nline2\nline3");
  expect(view!.state.selection.main.head).toBe(text().length);
});

test("with text behind the cursor only the first line of a suggestion shows and is taken", async () => {
  const { p, calls } = provider();
  open("ab", p);
  view!.dispatch({ selection: { anchor: 1 } });
  await type("x");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("1\n2");
  await expect.poll(ghostText).toEqual(["1"]);
  // the hint is a row of its own, so the rest of the line is not pushed aside
  expect(hint()).toBe("Tab accept · Esc dismiss");
  await type("{Tab}");
  expect(text()).toBe("ax1b");
});

test("a truncated suggestion is reported as partial acceptance, not whole", async () => {
  const own = provider();
  const taken: [string, boolean][] = [];
  const source: GhostProvider = { ...own.p, accepted: (t, whole) => taken.push([t, whole]) };
  open("ab", own.p, [ghostSource.of(() => source)]);
  view!.dispatch({ selection: { anchor: 1 } });
  await type("x");
  await expect.poll(() => own.calls.length).toBe(1);
  own.calls[0].answer("1\n2");
  await expect.poll(ghostText).toEqual(["1"]);
  await type("{Tab}");
  expect(text()).toBe("ax1b");
  // the provider's "\n2" was never shown, so Tab took only part of its answer
  expect(taken).toEqual([["1", false]]);
});

test("typing the start of the suggestion shrinks it without asking again, other typing drops it", async () => {
  const { p, calls } = provider();
  open("x", p);
  await type("y");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("foo(bar)");
  await expect.poll(ghostText).toEqual(["foo(bar)"]);
  await type("fo");
  await expect.poll(ghostText).toEqual(["o(bar)"]);
  expect(calls.length).toBe(1);
  await type("z");
  await expect.poll(ghostText).toEqual([]);
  // the mismatch is a keystroke like any other: it asks again
  await expect.poll(() => calls.length).toBe(2);
  expect(text()).toBe("xyfoz");
});

test("Mod+Right takes one word at a time, Esc drops the rest", async () => {
  const { p, calls } = provider();
  open("a", p);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer(" one two");
  await expect.poll(ghostText).toEqual([" one two"]);
  // Mod is Cmd on a Mac, Ctrl elsewhere
  const mod = /Mac/.test(navigator.platform) ? "Meta" : "Control";
  await type(`{${mod}>}{ArrowRight}{/${mod}}`);
  expect(text()).toBe("ab one");
  expect(ghostText()).toEqual([" two"]);
  await type("{Escape}");
  expect(ghostText()).toEqual([]);
  expect(text()).toBe("ab one");
});

test("Tab without a suggestion behaves as before", async () => {
  const { p } = provider();
  open("a", p);
  await type("{Tab}");
  // what Tab did before ghost completion: indent the line
  expect(text()).toBe("  a");
});

test("a non-empty selection drops the suggestion and keeps late answers away", async () => {
  const { p, calls } = provider();
  open("ab", p);
  await type("c");
  await expect.poll(() => calls.length).toBe(1);
  // A selection that ends at the same head as the pending request.
  view!.dispatch({ selection: { anchor: 2, head: 3 } });
  calls[0].answer("def");
  await new Promise((r) => setTimeout(r, 30));
  expect(ghostText()).toEqual([]);
  // And one made while the suggestion is already showing.
  view!.dispatch({ selection: { anchor: 3 } });
  await type("x");
  await expect.poll(() => calls.length).toBe(2);
  calls[1].answer("yz");
  await expect.poll(ghostText).toEqual(["yz"]);
  view!.dispatch({ selection: { anchor: 3, head: 4 } });
  expect(ghostText()).toEqual([]);
  expect(text()).toBe("abcx");
});

test("a provider that throws synchronously is ignored", async () => {
  let calls = 0;
  const p: GhostProvider = {
    suggest: () => {
      calls++;
      if (calls === 1) {
        throw new Error("boom");
      }
      return Promise.resolve("ok");
    },
  };
  open("a", p);
  await type("b");
  await expect.poll(() => calls).toBe(1);
  await type("c");
  await expect.poll(() => calls).toBe(2);
  await expect.poll(ghostText).toEqual(["ok"]);
});

test("a snippet's Tab and Esc stay with the snippet", async () => {
  const { p, calls } = provider();
  open("x", p);
  snippet("wrap(${1:one}, ${2:two})${0}")(view!, null as never, 0, 1);
  await type("x");
  await new Promise((r) => setTimeout(r, 50));
  expect(calls.length).toBe(0);
  await type("{Tab}");
  await type("y");
  expect(text()).toBe("wrap(x, y)");
  expect(hasNextSnippetField(view!.state) || hasPrevSnippetField(view!.state)).toBe(true);
  await type("{Escape}");
  expect(hasNextSnippetField(view!.state) || hasPrevSnippetField(view!.state)).toBe(false);
});

test("a new keystroke aborts the running request, and a late answer is ignored", async () => {
  const { p, calls } = provider();
  open("a", p);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  await type("c");
  expect(calls[0].signal.aborted).toBe(true);
  await expect.poll(() => calls.length).toBe(2);
  calls[0].answer("stale");
  await new Promise((r) => setTimeout(r, 20));
  expect(ghostText()).toEqual([]);
  calls[1].answer("fresh");
  await expect.poll(ghostText).toEqual(["fresh"]);
});

test("moving the cursor drops the suggestion", async () => {
  const { p, calls } = provider();
  open("a", p);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("zz");
  await expect.poll(ghostText).toEqual(["zz"]);
  await type("{ArrowLeft}");
  expect(ghostText()).toEqual([]);
});

test("with Vim it asks only in insert mode", async () => {
  setVim(true);
  const { p, calls } = provider();
  open("abc", p, [vimExtensions(true)], 60);
  // normal mode: 0x deletes a character, which is a command and not typing
  await type("0x");
  expect(text()).toBe("bc");
  await new Promise((r) => setTimeout(r, 60));
  expect(calls.length).toBe(0);
  await type("iq");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("rs");
  await expect.poll(ghostText).toEqual(["rs"]);
  await type("{Tab}");
  expect(text()).toBe("qrsbc");
});

test("settings.json's ghost.enabled is off by default: nothing asks", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const ask = vi.fn(() => Promise.resolve(null));
  setGhostProvider({ suggest: ask });
  setVim(false);
  view = new EditorView({ parent: el, state: EditorState.create({ doc: "a", extensions: editorExtensions() }) });
  view.focus();
  await type("bc");
  await new Promise((r) => setTimeout(r, 400));
  expect(ask).not.toHaveBeenCalled();
});

test("a cursor move during the pause drops the pending ask for the old spot", async () => {
  const { p, calls } = provider();
  open("a", p, [], 80);
  await type("b");
  view!.dispatch({ selection: { anchor: 0 } });
  await new Promise((r) => setTimeout(r, 250));
  expect(calls.length).toBe(0);
});

test("with Vim, Esc on column 0 drops the suggestion and leaves insert mode", async () => {
  setVim(true);
  const { p, calls } = provider();
  open("", p, [vimExtensions(true)], 60);
  // q, then deleted again: an empty line with the cursor on column 0
  await type("iq");
  await expect.poll(() => calls.length).toBe(1);
  view!.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });
  // the first request was for the q, the second for the empty line
  await expect.poll(() => calls.length).toBe(2);
  calls[1].answer("zz");
  await expect.poll(ghostText).toEqual(["zz"]);
  await type("{Escape}");
  await expect.poll(ghostText).toEqual([]);
  // normal mode now: Tab does what it did before (indent), not the dropped suggestion
  await type("{Tab}");
  expect(text()).not.toContain("zz");
});

test("an open completion list takes over: a late answer is never set as a suggestion", async () => {
  const { p, calls } = provider();
  const source = () => ({ from: 0, options: [{ label: "abc" }] });
  let seen = false;
  open("a", p, [
    autocompletion({ override: [source], activateOnTyping: false }),
    EditorView.updateListener.of((u) => {
      seen ||= !!u.state.field(ghostField);
    }),
  ]);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  // the list opens while the request runs
  startCompletion(view!);
  await expect.poll(() => completionStatus(view!.state)).toBe("active");
  calls[0].answer("zz");
  await new Promise((r) => setTimeout(r, 30));
  expect(seen).toBe(false);
});

test("a suggestion that shows when the list opens is dropped", async () => {
  const { p, calls } = provider();
  const source = () => ({ from: 0, options: [{ label: "abc" }] });
  open("a", p, [autocompletion({ override: [source], activateOnTyping: false })]);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("zz");
  await expect.poll(ghostText).toEqual(["zz"]);
  startCompletion(view!);
  await expect.poll(ghostText).toEqual([]);
});

test("moving the cursor aborts a request that is already running", async () => {
  const { p, calls } = provider();
  open("a", p);
  await type("b");
  await expect.poll(() => calls.length).toBe(1);
  view!.dispatch({ selection: { anchor: 0 } });
  expect(calls[0].signal.aborted).toBe(true);
});

test("during a dead key or IME composition nothing is asked or shown, afterwards it is", async () => {
  const { p, calls } = provider();
  open("a", p);
  let composing = true;
  Object.defineProperty(view!, "composing", { get: () => composing, configurable: true });
  await type("b");
  await new Promise((r) => setTimeout(r, 80));
  expect(calls.length).toBe(0);
  composing = false;
  await expect.poll(() => calls.length).toBe(1);
  // a composition that starts while the request runs also holds the answer back
  composing = true;
  calls[0].answer("zz");
  await new Promise((r) => setTimeout(r, 30));
  expect(ghostText()).toEqual([]);
});

test("the dev fake starts its code on a new line, indented like the cursor line", async () => {
  const { suggestFake } = await import("../ghost");
  const doc = EditorState.create({ doc: "\t\tx := 1" }).doc;
  const text = await suggestFake(doc, doc.length);
  expect(text?.split("\n")).toEqual(["", "\t\tif err != nil {", "\t\t\treturn err", "\t\t}"]);
});

test("putting the cursor somewhere asks after the pause, without typing", async () => {
  const { p, calls } = provider();
  open("one\ntwo", p);
  view!.dispatch({ selection: { anchor: 3 }, userEvent: "select.pointer" });
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].pos).toBe(3);
  calls[0].answer("zz");
  await expect.poll(ghostText).toEqual(["zz"]);
});

test("with Vim, entering insert mode asks after the pause", async () => {
  setVim(true);
  const { p, calls } = provider();
  open("abc", p, [vimExtensions(true)]);
  await new Promise((r) => setTimeout(r, 40));
  expect(calls.length).toBe(0);
  await type("A");
  await expect.poll(() => calls.length).toBe(1);
  calls[0].answer("zz");
  await expect.poll(ghostText).toEqual(["zz"]);
});

test("with Vim, o (mode change and new line in one key) sends one request", async () => {
  setVim(true);
  const { p, calls } = provider();
  open("abc", p, [vimExtensions(true)], 40);
  await type("o");
  await new Promise((r) => setTimeout(r, 160));
  expect(calls.length).toBe(1);
  expect(calls.filter((c) => !c.signal.aborted).length).toBe(1);
});

test("an editor's own source wins over the app-wide provider, and is told what was taken", async () => {
  const app = provider();
  const own = provider();
  const taken: [string, boolean][] = [];
  const source: GhostProvider = { ...own.p, accepted: (t, whole) => taken.push([t, whole]) };
  // the line after "ab" is where the cursor stands: one word, then the rest
  open("ab", app.p, [ghostSource.of(() => source)]);
  await type("c");
  await expect.poll(() => own.calls.length).toBe(1);
  expect(app.calls).toEqual([]);
  own.calls[0].answer(" one two");
  await expect.poll(ghostText).toEqual([" one two"]);
  await type(
    `{${navigator.platform.includes("Mac") ? "Meta" : "Control"}>}{ArrowRight}{/${navigator.platform.includes("Mac") ? "Meta" : "Control"}}`,
  );
  expect(text()).toBe("abc one");
  expect(taken).toEqual([[" one", false]]);
  await type("{Tab}");
  expect(text()).toBe("abc one two");
  expect(taken).toEqual([
    [" one", false],
    [" two", true],
  ]);
});

test("a source that has nothing to say (null) leaves it to the app-wide provider", async () => {
  const app = provider();
  open("ab", app.p, [ghostSource.of(() => null)]);
  await type("c");
  await expect.poll(() => app.calls.length).toBe(1);
});

// Models often answer with closers that already stand behind the cursor (closeBrackets or a picked call put them).
for (const [doc, at, answer, want] of [
  ["helper()", 7, "1, 2)", "helper(1, 2)"],
  ["a(helper())", 9, "len(x)))", "a(helper(len(x)))"],
  ["foo(bar()", 8, "1)", "foo(bar(1))"], // one `(` is still open: its closer is wanted
  ["items.map()", 10, "x => {\n  return x;\n}", "items.map(x => {\n  return x;\n})"],
] as const) {
  test(`suggestion ${JSON.stringify(answer)} in ${doc} leaves the brackets balanced`, async () => {
    const { p, calls } = provider();
    open(doc, p);
    view!.dispatch({ selection: { anchor: at }, userEvent: "select" });
    await expect.poll(() => calls.length).toBe(1);
    calls[0].answer(answer);
    await expect.poll(() => ghostText().length).toBeGreaterThan(0);
    await type("{Tab}");
    expect(text()).toBe(want);
  });
}

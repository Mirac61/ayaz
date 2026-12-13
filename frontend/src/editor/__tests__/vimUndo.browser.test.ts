import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { setVim } from "../../core/settings";
import { editorExtensions } from "../editor";
import { joinToEvent } from "../vimUndo";

let view: EditorView | null = null;
afterEach(() => {
  vi.useRealTimers();
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
  setVim(true);
});

function open(doc: string, vim = true) {
  const el = document.createElement("div");
  document.body.append(el);
  setVim(vim);
  view = new EditorView({ parent: el, state: EditorState.create({ doc, extensions: editorExtensions() }) });
  view.focus();
  return view;
}

const text = () => view!.state.doc.toString();

test("cw, ciw and o with the text typed after them are one undo step each", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  open("func agentEnv(auth)");
  await userEvent.keyboard("wcwfoo");
  vi.setSystemTime(Date.now() + 600);
  await userEvent.keyboard("Bar{Escape}");
  expect(text()).toBe("func fooBar(auth)");
  await userEvent.keyboard("u");
  expect(text()).toBe("func agentEnv(auth)");

  await userEvent.keyboard("ciwzz{Escape}");
  expect(text()).toBe("func zz(auth)");
  await userEvent.keyboard("u");
  expect(text()).toBe("func agentEnv(auth)");

  await userEvent.keyboard("onext{Escape}");
  expect(text()).toBe("func agentEnv(auth)\nnext");
  await userEvent.keyboard("u");
  expect(text()).toBe("func agentEnv(auth)");
});

test("an insert opened with i undoes only its own text", async () => {
  open("abc");
  await userEvent.keyboard("x");
  await userEvent.keyboard("iXY{Escape}");
  expect(text()).toBe("XYbc");
  await userEvent.keyboard("u");
  expect(text()).toBe("bc");
});

test("two x are two undo steps", async () => {
  open("abc");
  await userEvent.keyboard("xx");
  expect(text()).toBe("c");
  await userEvent.keyboard("u");
  expect(text()).toBe("bc");
  await userEvent.keyboard("u");
  expect(text()).toBe("abc");
});

test("without Vim, typing still groups by pauses as before", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  open("", false);
  await userEvent.keyboard("ab");
  vi.setSystemTime(Date.now() + 600);
  await userEvent.keyboard("cd");
  expect(text()).toBe("abcd");
  undo(view!);
  expect(text()).toBe("ab");
});

test("another pane's change ends the insert's undo step", async () => {
  open("");
  await userEvent.keyboard("iX");
  view!.dispatch({ changes: { from: 0, insert: "-" }, annotations: Transaction.addToHistory.of(false) });
  await userEvent.keyboard("Y{Escape}");
  expect(text()).toBe("-XY");
  await userEvent.keyboard("u");
  expect(text()).toBe("-X");
});

test("a state restored in insert mode does not join later normal commands to that insert", async () => {
  open("abc");
  await userEvent.keyboard("iX");
  // switch to another buffer and back: a new Vim starts in normal mode on the saved state
  const saved = view!.state;
  view!.setState(EditorState.create({ doc: "other", extensions: editorExtensions() }));
  await new Promise((r) => setTimeout(r));
  view!.setState(saved);
  view!.focus();
  await new Promise((r) => setTimeout(r));
  expect(joinToEvent(view!.state.update({ changes: { from: 0, insert: "q" } }))).toBe(false);
});

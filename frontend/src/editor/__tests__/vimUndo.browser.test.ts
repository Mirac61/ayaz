import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { setVim } from "../../core/settings";
import { editorExtensions } from "../editor";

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

import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getCM, Vim } from "@replit/codemirror-vim";
import { editorExtensions, setNumbers } from "../../editor";
import { installVim } from "../setup";
import { defaultKeymap } from "../../../core/keymap";

const ran: string[] = [];
installVim(
  (id, arg) => void ran.push(arg ? `${id} ${arg}` : id),
  defaultKeymap().filter((b) => b.context === "normal"),
  () => {},
);

let view: EditorView;
afterEach(() => {
  const box = view.dom.parentElement;
  view.destroy();
  box?.remove();
  ran.length = 0;
  localStorage.removeItem("ayaz.number");
  localStorage.removeItem("ayaz.relativenumber");
});

function mount(doc: string) {
  const el = document.createElement("div");
  document.body.append(el);
  view = new EditorView({ parent: el, state: EditorState.create({ doc, extensions: editorExtensions() }) });
  view.focus();
  return view;
}
const keys = (...k: string[]) => {
  for (const key of k) {
    Vim.handleKey(getCM(view) as never, key, "user");
  }
};
const ex = (line: string) => Vim.handleEx(getCM(view) as never, line);
const at = () => {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return [line.number, head - line.from];
};

describe("vim basics", () => {
  test("ZZ, ZQ and the buffer and window ex commands run commands", async () => {
    mount("a");
    await userEvent.keyboard("ZZZQ");
    for (const line of ["b main", "ls", "buffers", "bn", "bp", "bd", "bd other.ts", "only"]) {
      ex(line);
    }
    expect(ran).toEqual([
      "file.saveClose",
      "pane.close !",
      "buffer.open main",
      "find.buffers",
      "find.buffers",
      "tab.next",
      "tab.prev",
      "tab.close",
      "tab.close other.ts",
      "pane.only",
    ]);
  });

  test(":set toggles numbers and wrap", () => {
    mount("a");
    for (const line of ["set nonu", "set rnu", "set nowrap", "set wrap"]) {
      ex(line);
    }
    expect(ran).toEqual(["view.number off", "view.relativeNumber on", "view.wrap off", "view.wrap on"]);
  });

  test("g; and g, walk the change list", () => {
    mount("one\ntwo\nthree");
    view.dispatch({ changes: { from: 0, insert: "x" } });
    view.dispatch({ changes: { from: view.state.doc.line(3).from, insert: "y" } });
    keys("g", ";");
    expect(at()).toEqual([3, 0]);
    keys("g", ";");
    expect(at()).toEqual([1, 0]);
    keys("g", ",");
    expect(at()).toEqual([3, 0]);
  });

  test("& repeats the last substitute, @: the last ex line", () => {
    mount("aa\naa\naa");
    ex("s/a/b/");
    keys("j", "&");
    expect(view.state.doc.toString()).toBe("ba\nba\naa");
    ex("s/a/c/");
    keys("j", "@", ":");
    expect(view.state.doc.toString()).toBe("ba\nbc\nca");
  });

  test("gp and gP leave the cursor after the put text", () => {
    mount("one\ntwo");
    keys("y", "y", "g", "p");
    expect(view.state.doc.toString()).toBe("one\none\ntwo");
    expect(at()).toEqual([3, 0]);
    keys("g", "g", "y", "l", "g", "P");
    expect(view.state.doc.toString()).toBe("oone\none\ntwo");
    expect(at()).toEqual([1, 1]);
  });

  test("setNumbers supports relative-only mode (0 on the cursor line) as well as hybrid, absolute and none", () => {
    mount("one\ntwo\nthree");
    view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
    const nums = () =>
      [...view.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")]
        .filter((e) => !e.parentElement?.classList.contains("cm-gutter-spacer"))
        .map((e) => e.textContent)
        // skip CodeMirror's sizing spacer
        .slice(1);

    // hybrid default
    expect(nums()).toEqual(["1", "2", "1"]);
    view.dispatch({ effects: setNumbers("number", false) });
    // nonu + rnu: 0 on cursor line
    expect(nums()).toEqual(["1", "0", "1"]);
    view.dispatch({ effects: setNumbers("relative", false) });
    // nonu + nornu
    expect(view.dom.querySelector(".cm-lineNumbers")).toBeNull();
    view.dispatch({ effects: setNumbers("number", true) });
    // nu + nornu: absolute
    expect(nums()).toEqual(["1", "2", "3"]);
  });
});

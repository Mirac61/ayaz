import { getCM } from "@replit/codemirror-vim";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import type { Files } from "../../core/backend";
import { isVim, loadSettings, setVim } from "../../core/settings";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  loadSettings("");
});

// The start page's keys question: choosing "Standard keys" takes every open editor out of Vim at once.
test("setVim(false) turns an open editor from Vim to standard editing, setVim(true) back", async () => {
  loadSettings("");
  localStorage.clear();
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  el.style.cssText = "position:relative;width:350px;height:200px";
  document.body.append(el);
  const files = {
    list: async () => [],
    readText: async () => ({ content: "hello", mtime: 1 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ tracked: false, text: "" }),
    gitBlame: async () => null,
  } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, el);
  try {
    await ed.open("a.txt", 1);
    const view = EditorView.findFromDOM(el)!;
    expect(isVim()).toBe(true);
    expect(getCM(view)).not.toBeNull();

    ed.setVim(false);
    expect(isVim()).toBe(false);
    expect(getCM(view)).toBeNull();

    ed.setVim(true);
    expect(isVim()).toBe(true);
    expect(getCM(view)).not.toBeNull();
  } finally {
    ed.detach(1, true);
    setVim(true);
  }
});

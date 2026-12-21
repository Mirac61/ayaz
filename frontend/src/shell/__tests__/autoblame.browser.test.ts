import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import type { Files } from "../../core/backend";
import { loadSettings, setVim } from "../../core/settings";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  loadSettings("");
  setVim(true);
});

// The blame that shows by itself when the cursor rests on a line: a line nobody committed has nothing to tell.
test("auto blame shows for a committed line and stays away from an uncommitted one", async () => {
  loadSettings('{"inlineBlame": true}');
  localStorage.clear();
  const el = Object.assign(document.createElement("div"), { className: "pane" });
  el.style.cssText = "position:relative;width:500px;height:200px";
  document.body.append(el);
  let info = { hash: "a1b2c3d4", author: "Ada", time: 1, summary: "fix", committed: true };
  let asked = 0;
  const files = {
    list: async () => [],
    readText: async () => ({ content: "one\ntwo\nthree", mtime: 1 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => ({ tracked: false, text: "" }),
    gitBlame: async () => {
      asked++;
      return info;
    },
  } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, el);
  try {
    await ed.open("a.txt", 1);
    const view = EditorView.findFromDOM(el)!;
    // off by default: not even asked
    loadSettings("");
    view.dispatch({ selection: { anchor: 5 } });
    await new Promise((r) => setTimeout(r, 600));
    expect(asked).toBe(0);
    loadSettings('{"inlineBlame": true}');
    ed.settingsChanged();
    await expect.poll(() => el.querySelector(".cm-blame")?.textContent).toContain("Ada");

    info = { ...info, committed: false };
    const before = asked;
    view.dispatch({ selection: { anchor: 9 } });
    await expect.poll(() => asked).toBeGreaterThan(before);
    await new Promise((r) => setTimeout(r, 100));
    expect(el.querySelector(".cm-blame")).toBeNull();
  } finally {
    ed.detach(1, true);
  }
});

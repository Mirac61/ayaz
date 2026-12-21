import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { topBlock } from "../../editor/diffmarks";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../../ui/ui.css";
import "../shell.css";

const lines = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `line ${from + i}`);
// HEAD: 60 lines. The file: the same, line 1 changed, 20 lines inserted after line 20, the last line removed.
const HEAD = lines(60).join("\n");
const FILE = ["line 1 changed", ...lines(19, 2), ...Array.from({ length: 20 }, (_, i) => `new ${i + 1}`), ...lines(39, 21)].join(
  "\n",
);

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) {
    cleanup.pop()!();
  }
});

async function split(side: "head" | "idx" = "head", staged = { text: HEAD, tracked: true }) {
  const host = document.createElement("div");
  host.style.cssText = "display:flex;width:700px;height:260px";
  const els = [1, 2].map((id) => {
    const el = document.createElement("div");
    el.className = id === 1 ? "pane active" : "pane";
    el.style.cssText = "position:relative;width:350px;height:260px";
    host.append(el);
    return el;
  });
  document.body.append(host);
  const files = {
    list: async () => [],
    readText: async () => ({ content: FILE, mtime: 1000 }),
    gitHead: async () => ({ tracked: false, text: "" }),
    gitIndex: async () => staged,
    gitBlame: async () => null,
    write: async () => ({ mtime: 2000 }),
  } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, els[0]);
  ed.attach(2, els[1]);
  cleanup.push(() => {
    ed.detach(1, true);
    ed.detach(2, true);
    host.remove();
  });
  if (side === "head") {
    await ed.buffers.virtual("head://a.txt", HEAD);
  }
  await ed.open("a.txt", 1);
  await ed.open(`${side}://a.txt`, 2);
  const view = (el: HTMLElement) => EditorView.findFromDOM(el)!;
  return { ed, file: els[0], head: els[1], fileView: view(els[0]), headView: view(els[1]) };
}

const frame = () => new Promise((r) => requestAnimationFrame(r));

// Lines that were never drawn have estimated heights, so the jump is repeated until they are measured.
async function scrollToLine(v: EditorView, n: number) {
  for (let i = 0; i < 4; i++) {
    const pos = v.state.doc.line(n).from;
    v.scrollDOM.scrollTop += v.documentTop + v.lineBlockAt(pos).top - v.scrollDOM.getBoundingClientRect().top;
    await frame();
  }
}

// Only the drawn lines are in the DOM: the view shows about a dozen.
const marked = (el: HTMLElement, cls: string) => [...el.querySelectorAll(`.cm-line.${cls}`)].map((e) => e.textContent);

describe("diff split in a pane pair", () => {
  test("both sides are marked, and marks follow an edit after a pause", async () => {
    const { ed, file, head } = await split();
    await vi.waitFor(() => expect(marked(head, "cm-diff-del")).toEqual(["line 1"]));
    expect(marked(file, "cm-diff-mod")).toEqual(["line 1 changed"]);

    await ed.edit("a.txt", [{ from: FILE.indexOf("line 3\n"), to: FILE.indexOf("line 3\n") + 6, insert: "edited 3" }]);
    await vi.waitFor(() => expect(marked(file, "cm-diff-mod")).toEqual(["line 1 changed", "edited 3"]), { timeout: 2000 });
    expect(marked(head, "cm-diff-del")).toEqual(["line 1", "line 3"]);
  });

  test("scrolling the active pane keeps the matching line on the other side, behind an inserted block", async () => {
    const { ed, fileView, headView } = await split();
    await vi.waitFor(() => expect(marked(headView.dom, "cm-diff-del").length).toBeGreaterThan(0));
    // file line 50 is HEAD line 30 (the 20 inserted lines come first)
    await scrollToLine(fileView, 50);
    ed.syncScroll(1);
    await vi.waitFor(() => expect(headView.state.doc.lineAt(topBlock(headView).from).number).toBe(30));
  });

  test("a commit's two sides are read-only, marked and scroll together", async () => {
    const host = document.createElement("div");
    host.style.cssText = "display:flex;width:700px;height:260px";
    const els = [1, 2].map(() => {
      const el = document.createElement("div");
      el.className = "pane";
      el.style.cssText = "position:relative;width:350px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    const files = {
      list: async () => [],
      gitFileAt: async (_path: string, rev: string) => ({ tracked: true, text: rev.endsWith("^") ? HEAD : FILE }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    ed.attach(1, els[0]);
    ed.attach(2, els[1]);
    cleanup.push(() => {
      ed.detach(1, true);
      ed.detach(2, true);
      host.remove();
    });
    // the diff opener names the pair; the paths alone do not tell a rename from two files
    ed.pairRevSides("rev://abcdef1234^/a.txt", "rev://abcdef1234/a.txt");
    await ed.open("rev://abcdef1234/a.txt", 1);
    await ed.open("rev://abcdef1234^/a.txt", 2);
    const after = EditorView.findFromDOM(els[0])!,
      before = EditorView.findFromDOM(els[1])!;
    await vi.waitFor(() => expect(marked(els[1], "cm-diff-del")).toEqual(["line 1"]));
    expect(marked(els[0], "cm-diff-mod")).toEqual(["line 1 changed"]);
    expect(after.state.readOnly).toBe(true);
    expect(before.state.readOnly).toBe(true);
    const tabHost = document.createElement("div");
    document.body.append(tabHost);
    cleanup.push(() => tabHost.remove());
    ed.setTabHost(tabHost);
    ed.setStrips([
      { id: 1, w: 350 },
      { id: 2, w: 350 },
    ]);
    await vi.waitFor(() =>
      expect([...tabHost.querySelectorAll(".tab-name")].map((e) => e.textContent)).toEqual(["abcdef1a.txt", "abcdef1^a.txt"]),
    );
    await scrollToLine(after, 50);
    ed.syncScroll(1);
    await vi.waitFor(() => expect(before.state.doc.lineAt(topBlock(before).from).number).toBe(30));
  });

  test("older revision tabs are released when the next commit opens", async () => {
    const host = document.createElement("div");
    host.style.cssText = "display:flex;width:700px;height:260px";
    const els = [1, 2].map(() => {
      const el = document.createElement("div");
      el.className = "pane";
      el.style.cssText = "position:relative;width:350px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    const files = {
      list: async () => [],
      gitFileAt: async () => ({ tracked: true, text: FILE }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    ed.attach(1, els[0]);
    ed.attach(2, els[1]);
    cleanup.push(() => {
      ed.detach(1, true);
      ed.detach(2, true);
      host.remove();
    });
    await ed.open("rev://aaaa1111/a.txt", 1);
    await ed.open("rev://aaaa1111^/a.txt", 2);
    const next = ["rev://bbbb2222/a.txt", "rev://bbbb2222^/a.txt"];
    await ed.open(next[0], 1);
    await ed.open(next[1], 2);
    ed.dropRevTabs(next);
    expect(ed.tabPaths(1)).toEqual([next[0]]);
    expect(ed.tabPaths(2)).toEqual([next[1]]);
    expect(ed.buffers.get("rev://aaaa1111/a.txt")).toBeUndefined();
  });

  test("a revision shown in a split pane keeps its tab when the next commit opens", async () => {
    const host = document.createElement("div");
    host.style.cssText = "display:flex;width:1050px;height:260px";
    const els = [1, 2, 3].map(() => {
      const el = document.createElement("div");
      el.className = "pane";
      el.style.cssText = "position:relative;width:350px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    const files = {
      list: async () => [],
      gitFileAt: async () => ({ tracked: true, text: FILE }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    ed.attach(1, els[0]);
    ed.attach(2, els[1]);
    ed.attach(3, els[2]);
    cleanup.push(() => {
      ed.detach(1, true);
      ed.detach(2, true);
      ed.detach(3, true);
      host.remove();
    });
    await ed.open("rev://aaaa1111/a.txt", 1);
    await ed.open("rev://aaaa1111^/a.txt", 2);
    await ed.open("rev://aaaa1111/a.txt", 3);
    const next = ["rev://bbbb2222/a.txt", "rev://bbbb2222^/a.txt"];
    await ed.open(next[0], 1);
    await ed.open(next[1], 2);
    ed.dropRevTabs(next);
    // The extra pane still shows the old side, so its tab and buffer stay usable.
    expect(ed.tabPaths(1)).toEqual([next[0]]);
    expect(ed.tabPaths(2)).toEqual([next[1]]);
    expect(ed.tabPaths(3)).toEqual(["rev://aaaa1111/a.txt"]);
    expect(ed.buffers.get("rev://aaaa1111/a.txt")).not.toBeUndefined();
  });

  test("two files of one commit are no diff pair, even side by side", async () => {
    const host = document.createElement("div");
    host.style.cssText = "display:flex;width:700px;height:260px";
    const els = [1, 2].map(() => {
      const el = document.createElement("div");
      el.className = "pane";
      el.style.cssText = "position:relative;width:350px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    const files = {
      list: async () => [],
      gitFileAt: async (path: string, rev: string) => ({
        tracked: true,
        text: path === "b.txt" || rev.endsWith("^") ? HEAD : FILE,
      }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    ed.attach(1, els[0]);
    ed.attach(2, els[1]);
    cleanup.push(() => {
      ed.detach(1, true);
      ed.detach(2, true);
      host.remove();
    });
    // a.txt at the commit and b.txt at its parent: unrelated files, so no marks and no coupled scrolling
    ed.pairRevSides("rev://abcdef1234^/b.txt", "rev://abcdef1234/b.txt");
    await ed.open("rev://abcdef1234/b.txt", 1);
    await ed.open("rev://abcdef1234^/a.txt", 2);
    await frame();
    await frame();
    expect(els[0].querySelectorAll(".cm-diff-add, .cm-diff-mod, .cm-diff-del").length).toBe(0);
    expect(els[1].querySelectorAll(".cm-diff-add, .cm-diff-mod, .cm-diff-del").length).toBe(0);
    const after = EditorView.findFromDOM(els[0])!,
      before = EditorView.findFromDOM(els[1])!;
    await scrollToLine(after, 50);
    ed.syncScroll(1);
    await frame();
    expect(before.state.doc.lineAt(topBlock(before).from).number).toBe(1);
  });

  test("closing one side takes the marks off the other", async () => {
    const { ed, file } = await split();
    await vi.waitFor(() => expect(marked(file, "cm-diff-mod").length).toBe(1));
    ed.detach(2, true);
    expect(file.querySelectorAll(".cm-diff-add, .cm-diff-mod, .cm-diff-del").length).toBe(0);
  });

  test("an index side is read again after a stage, and the marks follow", async () => {
    const staged = { text: HEAD, tracked: true };
    const { ed, file, headView } = await split("idx", staged);
    await vi.waitFor(() => expect(marked(file, "cm-diff-mod")).toEqual(["line 1 changed"]));
    expect(headView.state.doc.line(1).text).toBe("line 1");

    const at = headView.state.doc.line(3).from;
    headView.dispatch({ selection: { anchor: at } });
    // the first line is staged now
    staged.text = HEAD.replace("line 1", "line 1 changed");
    ed.gitChanged();
    await vi.waitFor(() => expect(headView.state.doc.line(1).text).toBe("line 1 changed"));
    await vi.waitFor(() => expect(marked(file, "cm-diff-mod")).toEqual([]));
    // the cursor stays on its line instead of jumping to the start
    expect(headView.state.doc.lineAt(headView.state.selection.main.head).number).toBe(3);
  });

  test("a comparison names the file once: the snapshot says only its version, and neither side has a +", async () => {
    const { ed } = await split("idx");
    const tabHost = document.createElement("div");
    document.body.append(tabHost);
    cleanup.push(() => tabHost.remove());
    ed.setTabHost(tabHost);
    ed.setStrips([
      { id: 1, w: 350 },
      { id: 2, w: 350 },
    ]);
    const bar = (id: number) => tabHost.querySelector<HTMLElement>(`.tabbar[data-group="${id}"]`)!;
    await vi.waitFor(() => expect(bar(2)).not.toBeNull());
    expect(bar(2).querySelector(".tab-name")!.textContent).toBe("INDEX");
    expect(bar(2).querySelectorAll(".tab")).toHaveLength(1);
    expect(bar(1).querySelector(".tab.active .tab-name")!.textContent).toBe("WORKINGa.txt");
    expect(tabHost.querySelector(".tab-plus")).toBeNull();
  });

  test("the merge view marks ours and theirs against the file in the middle", async () => {
    // ours changes line 5 and adds ten lines after line 20, theirs changes line 8
    const OURS = [...lines(20), ...Array.from({ length: 10 }, (_, i) => `extra ${i + 1}`), ...lines(40, 21)]
      .join("\n")
      .replace("line 5", "ours 5");
    const THEIRS = lines(60).join("\n").replace("line 8", "theirs 8");
    const MID = lines(60).join("\n");
    const host = document.createElement("div");
    host.style.cssText = "display:flex;width:900px;height:260px";
    const els = [1, 2, 3].map((id) => {
      const el = document.createElement("div");
      el.className = id === 1 ? "pane active" : "pane";
      el.style.cssText = "position:relative;width:300px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    const files = {
      list: async () => [],
      readText: async () => ({ content: MID, mtime: 1000 }),
      gitHead: async () => ({ tracked: false, text: "" }),
      gitIndex: async () => ({ tracked: false, text: "" }),
      gitStage: async (_: string, n: number) => ({ tracked: true, text: n === 2 ? OURS : THEIRS }),
      gitBlame: async () => null,
      write: async () => ({ mtime: 2000 }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    els.forEach((el, i) => ed.attach(i + 1, el));
    cleanup.push(() => {
      [1, 2, 3].forEach((id) => ed.detach(id, true));
      host.remove();
    });
    await ed.open("a.txt", 1);
    await ed.open("stage://2/a.txt", 2);
    await ed.open("stage://3/a.txt", 3);
    await vi.waitFor(() => expect(marked(els[1], "cm-diff-del")).toContain("ours 5"));
    await vi.waitFor(() => expect(marked(els[2], "cm-diff-del")).toEqual(["theirs 8"]));
    // the file in the middle is marked against ours only (not theirs: line 8), and its tab says RESULT
    expect(marked(els[0], "cm-diff-mod")).toEqual(["line 5"]);
    const tabHost = document.createElement("div");
    document.body.append(tabHost);
    cleanup.push(() => tabHost.remove());
    ed.setTabHost(tabHost);
    ed.setStrips([1, 2, 3].map((id) => ({ id, w: 300 })));
    await vi.waitFor(() => expect(tabHost.querySelectorAll(".tabbar")).toHaveLength(3));
    expect(tabHost.querySelector('.tabbar[data-group="1"] .tab.active .tab-name')!.textContent).toBe("RESULTa.txt");
    expect(tabHost.querySelector('.tabbar[data-group="2"] .tab-name')!.textContent).toBe("OURS");
    expect(tabHost.querySelector('.tabbar[data-group="3"] .tab-name')!.textContent).toBe("THEIRS");

    // scrolling ours moves theirs too, through the file in the middle: ours line 50 is file line 40 behind the ten extra lines
    const view = (el: HTMLElement) => EditorView.findFromDOM(el)!;
    await scrollToLine(view(els[1]), 50);
    ed.syncScroll(2);
    await vi.waitFor(() => expect(view(els[2]).state.doc.lineAt(topBlock(view(els[2])).from).number).toBe(40));
  });

  test("a commit's image side opens as text, not in the image viewer", async () => {
    // the app registers the image viewer at startup; a revision side must not use it
    await import("../../viewers/image");
    const host = document.createElement("div");
    const el = document.createElement("div");
    el.className = "pane active";
    el.style.cssText = "position:relative;width:350px;height:260px";
    host.append(el);
    document.body.append(host);
    const files = {
      list: async () => [],
      gitFileAt: async () => ({ tracked: true, text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    ed.attach(1, el);
    cleanup.push(() => {
      ed.detach(1, true);
      host.remove();
    });
    expect(await ed.open("rev://abc1234/logo.svg", 1, true)).toBe(1);
    // a tab click opens the path again without the source flag: it must stay a text side
    expect(await ed.open("rev://abc1234/logo.svg", 1)).toBe(1);
    const view = EditorView.findFromDOM(el);
    expect(view).not.toBeNull();
    expect(view!.state.doc.toString()).toContain("<svg");
    expect(view!.state.readOnly).toBe(true);
    expect(ed.pathOf(1)).toBe("rev://abc1234/logo.svg");
  });

  test("gitChanged closes merge sides once both conflict stages are gone (after git add)", async () => {
    const host = document.createElement("div");
    const els = [1, 2, 3].map((id) => {
      const el = document.createElement("div");
      el.className = id === 1 ? "pane active" : "pane";
      el.style.cssText = "position:relative;width:300px;height:260px";
      host.append(el);
      return el;
    });
    document.body.append(host);
    let conflicted = true;
    const files = {
      list: async () => [],
      readText: async () => ({ content: "result\n", mtime: 1000 }),
      gitHead: async () => ({ tracked: false, text: "" }),
      gitIndex: async () => ({ tracked: false, text: "" }),
      gitStage: async (_: string, n: number) =>
        conflicted ? { tracked: true, text: n === 2 ? "ours\n" : "theirs\n" } : { tracked: false, text: "" },
      gitBlame: async () => null,
    } as unknown as Files;
    const ed = new Editors(files, "/ws", "", () => {});
    const resolved: string[] = [];
    ed.onMergeResolved = async (path) => {
      resolved.push(path);
    };
    els.forEach((el, i) => ed.attach(i + 1, el));
    cleanup.push(() => {
      [1, 2, 3].forEach((id) => ed.detach(id, true));
      host.remove();
    });
    await ed.open("a.txt", 1);
    await ed.open("stage://2/a.txt", 2);
    await ed.open("stage://3/a.txt", 3);
    // Still conflicted: gitChanged keeps the merge view open.
    ed.gitChanged();
    await new Promise((r) => setTimeout(r, 30));
    expect(resolved).toEqual([]);
    // After git add, stages 2 and 3 disappear: onMergeResolved fires once for the file.
    conflicted = false;
    ed.gitChanged();
    await vi.waitFor(() => expect(resolved).toEqual(["a.txt"]));
  });
});

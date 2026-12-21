import { EditorState, type Text } from "@codemirror/state";
import { expect, test, vi } from "vitest";
import type { Buffer } from "../../../core/buffers";
import type { Files } from "../../../core/backend";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { browseURL, commitAction, gitCommands } from "../git";
import { settings } from "../../../core/settings";

// The clipboard is a Wails binding, which a unit test has none of.
vi.mock("../../../core/backend", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../../core/backend")>();
  return {
    ...mod,
    backend: { ...mod.backend, copy: vi.fn(), configFolder: vi.fn(), settings: vi.fn(), saveSettings: vi.fn() },
  };
});
import { backend } from "../../../core/backend";

const commit = (hash: string, subject: string) => ({
  hash,
  short: hash.slice(0, 4),
  author: "t",
  time: 1,
  subject,
  parents: [],
  refs: [],
});

// A Ctx with just what git.fileHistory touches: one open buffer and its commits.
async function fileHistory(path: string, commits: ReturnType<typeof commit>[], at: { text: string; tracked: boolean }) {
  const log: string[] = [];
  const b = { path, state: { doc: EditorState.create({ doc: "now\n" }).doc } } as unknown as Buffer;
  let picker: PickerSource | null = null;
  const c = {
    files: {
      gitFileLog: async (p: string) => (log.push(`log ${p}`), commits),
      gitFileAt: async (p: string, rev: string) => (log.push(`at ${p} ${rev}`), at),
    } as unknown as Files,
    ed: { current: () => b, diffWith: (t: Text) => void log.push(`diffWith ${JSON.stringify(t.toString())}`) },
    say: (t: string) => void log.push(`say ${t}`),
    fail: (t: string) => void log.push(`fail ${t}`),
    setPicker: (p: PickerSource | null) => void (picker = p),
  } as unknown as Ctx;
  await gitCommands(c)
    .find((x) => x.id === "git.fileHistory")!
    .run();
  const pick = async (i: number) => {
    picker!.pick({ label: "x" }, i, false);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { log, pick, picker: () => picker };
}

test("file history lists the commits and Enter diffs against that commit's text", async () => {
  const h = await fileHistory("a.txt", [commit("aaaa1111", "edit"), commit("bbbb2222", "add")], {
    text: "old\r\n",
    tracked: true,
  });
  const items = await h.picker()!.query("", () => {});
  expect(items.map((i) => i.label)).toEqual(["edit", "add"]);
  await h.pick(1);
  expect(h.log).toContain("at a.txt bbbb2222");
  expect(h.log).toContain('diffWith "old\\n"');
});

test("file history says so when the file did not exist at that commit", async () => {
  const h = await fileHistory("a.txt", [commit("aaaa1111", "edit")], { text: "", tracked: false });
  await h.pick(0);
  expect(h.log.some((l) => l.startsWith("fail a.txt did not exist at aaaa"))).toBe(true);
  expect(h.log.some((l) => l.startsWith("diffWith"))).toBe(false);
});

test("file history refuses library files and reports a file without commits", async () => {
  const lib = await fileHistory("/usr/lib/x.go", [], { text: "", tracked: false });
  expect(lib.log).toEqual(["fail No file in this folder"]);
  expect(lib.picker()).toBeNull();
  const none = await fileHistory("new.txt", [], { text: "", tracked: false });
  expect(none.log).toEqual(["log new.txt", 'fail No commits for "new.txt" yet']);
});

// A Ctx with just what git.diffIndex and git.mergeView touch.
function ctx(path: string | null, id = "git.diffIndex") {
  const log: string[] = [];
  const c = {
    ed: {
      current: () => (path ? ({ path } as Buffer) : null),
      diffIndex: async (p: string) => void log.push(`index ${p}`),
      mergeView: async (p: string) => void log.push(`merge ${p}`),
    },
    fail: (t: string) => void log.push(`fail ${t}`),
  } as unknown as Ctx;
  const run = () =>
    gitCommands(c)
      .find((x) => x.id === id)!
      .run();
  return { log, run };
}

test("git.diffIndex opens the split for the file; without a file it says so", async () => {
  const none = ctx(null);
  await none.run();
  expect(none.log).toEqual(["fail No file open"]);

  const f = ctx("src/a.go");
  await f.run();
  expect(f.log).toEqual(["index src/a.go"]);
});

test("git.diffIndex from a snapshot side uses the real file; absolute paths are refused", async () => {
  const side = ctx("idx://src/a.go");
  await side.run();
  expect(side.log).toEqual(["index src/a.go"]);
  const head = ctx("head://src/a.go");
  await head.run();
  expect(head.log).toEqual(["index src/a.go"]);
  const abs = ctx("/etc/hosts");
  await abs.run();
  expect(abs.log).toEqual(["fail Cannot diff absolute paths"]);
});

test("git.mergeView opens the merge view for the real file, from any of its sides", async () => {
  const f = ctx("src/a.go", "git.mergeView");
  await f.run();
  expect(f.log).toEqual(["merge src/a.go"]);
  const side = ctx("stage://2/src/a.go", "git.mergeView");
  await side.run();
  expect(side.log).toEqual(["merge src/a.go"]);
  const none = ctx(null, "git.mergeView");
  await none.run();
  expect(none.log).toEqual(["fail No file open"]);
});

// git.lineHistory with the cursor or a selection on a three-line file
async function lineHistory(anchor: number, head: number, doc = "one\ntwo\nthree\n", committed = doc, visualLine = false) {
  const log: string[] = [];
  const state = EditorState.create({ doc, selection: { anchor, head } });
  const b = { path: "a.txt", state } as unknown as Buffer;
  let picker: PickerSource | null = null;
  const c = {
    files: {
      gitHead: async () => ({ tracked: true, text: committed.replace(/\n/g, "\r\n") }),
      gitLineLog: async (p: string, from: number, to: number) => {
        log.push(`lines ${p} ${from} ${to}`);
        return [commit("aaaa1111", "edit")];
      },
      gitCommitURL: async () => {
        throw new Error("no remote named origin");
      },
    } as unknown as Files,
    ed: { current: () => b, activeView: () => ({ state, cm: { state: { vim: { visualLine } } } }) },
    say: (t: string) => void log.push(`say ${t}`),
    fail: (t: string) => void log.push(`fail ${t}`),
    setPicker: (p: PickerSource | null) => void (picker = p),
  } as unknown as Ctx;
  await gitCommands(c)
    .find((x) => x.id === "git.lineHistory")!
    .run();
  return { log, picker: () => picker };
}

test("line history asks for the cursor line, or the selected lines in either direction", async () => {
  expect((await lineHistory(5, 5)).log).toEqual(["lines a.txt 2 2"]);
  expect((await lineHistory(9, 1)).log).toEqual(["lines a.txt 1 3"]);
  // ending at the start of line 3 leaves line 3 out
  expect((await lineHistory(0, 8)).log).toEqual(["lines a.txt 1 2"]);
});

test("line history clamps a cursor after the last line break to the last real line", async () => {
  expect((await lineHistory(4, 4, "one\n", "one\n")).log).toEqual(["lines a.txt 1 1"]);
});

test("line history keeps the last line of a file without a final line break", async () => {
  // "one\ntwo" has no synthetic empty line: line 2 is the last line git has
  expect((await lineHistory(7, 7, "one\ntwo", "one\ntwo")).log).toEqual(["lines a.txt 2 2"]);
});

test("line history keeps an empty last line of a linewise selection", async () => {
  expect((await lineHistory(0, 4, "one\n\nthree\n", "one\n\nthree\n", true)).log).toEqual(["lines a.txt 1 2"]);
});

test("line history does not run when the text differs from the committed file, saved or not", async () => {
  const h = await lineHistory(0, 0, "new\n", "old\n");
  expect(h.log).toEqual(["fail Commit your changes first: line numbers must match the committed file"]);
  expect(h.picker()).toBeNull();
});

test("a commit's file links to its commit, a working file to its line", async () => {
  const calls: string[] = [];
  const files = {
    gitCommitURL: async (rev: string) => (calls.push(`commit ${rev}`), "https://x/commit"),
    gitBrowseURL: async (path: string, line: number, permalink: boolean) => (
      calls.push(`browse ${path} ${line} ${permalink}`),
      "https://x/browse"
    ),
  };
  expect(await browseURL(files, "rev://abc123^/src/a.go", 3, false)).toBe("https://x/commit");
  expect(await browseURL(files, "src/a.go", 3, true)).toBe("https://x/browse");
  expect(calls).toEqual(["commit abc123", "browse src/a.go 3 true"]);
});

test("copying a commit's hash reports it", async () => {
  const say: string[] = [],
    fail: string[] = [];
  await commitAction(
    {} as Files,
    (t) => say.push(t),
    (t) => fail.push(t),
    "copy",
    { hash: "aaaa1111", short: "aaaa" },
  );
  expect(backend.copy).toHaveBeenCalledWith("aaaa1111");
  expect(say).toEqual(["Copied the hash of aaaa"]);
  expect(fail).toEqual([]);
});

test("<C-o> on a listed commit reports why it cannot open", async () => {
  const h = await lineHistory(0, 0);
  const key = h.picker()!.key!;
  expect(key.match({ key: "o", ctrlKey: true } as never)).toBe(true);
  expect(key.match({ key: "x", ctrlKey: true } as never)).toBe(false);
  key.run();
  await vi.waitFor(() => expect(h.log).toContain("fail no remote named origin"));
});

test("git.toggleInlineBlame turns blame on in settings.json, and off again by dropping the line", async () => {
  const log: string[] = [];
  const c = {
    ed: { settingsChanged: () => void log.push("changed") },
    say: (t: string) => void log.push(t),
    fail: (t: string) => void log.push(`fail ${t}`),
  } as unknown as Ctx;
  const toggle = gitCommands(c).find((x) => x.id === "git.toggleInlineBlame")!;
  let file = '{\n  "wrap": true\n}\n';
  vi.mocked(backend.settings).mockImplementation(async () => file);
  vi.mocked(backend.saveSettings).mockImplementation(async (_was, next) => void (file = next));

  await toggle.run();
  expect(file).toContain('"inlineBlame": true');
  expect(settings().inlineBlame).toBe(true);
  expect(log).toEqual(["changed", "Inline blame on"]);

  await toggle.run();
  expect(file).not.toContain("inlineBlame");
  expect(file).toContain('"wrap": true');
  expect(settings().inlineBlame).toBe(false);
  expect(log.slice(2)).toEqual(["changed", "Inline blame off"]);
});

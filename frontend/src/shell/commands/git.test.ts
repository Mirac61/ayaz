import { EditorState, type Text } from "@codemirror/state";
import { expect, test } from "vitest";
import type { Buffer } from "../../core/buffers";
import type { Files } from "../../core/backend";
import type { PickerSource } from "../Picker";
import type { Ctx } from "./context";
import { gitCommands } from "./git";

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

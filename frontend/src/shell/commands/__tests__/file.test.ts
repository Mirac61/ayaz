import { EditorState, type Text } from "@codemirror/state";
import { afterEach, expect, test, vi } from "vitest";
import type { Buffer } from "../../../core/buffers";
import type { Files } from "../../../core/backend";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { dropInTree } from "../../dnd";
import { fileCommands } from "../file";

afterEach(() => vi.unstubAllGlobals());

// A Ctx with just what file.history touches: one open buffer, two saves in the history.
async function history(old: string, current = "new text\n", editFails = false) {
  const log: string[] = [];
  const doc = EditorState.create({ doc: current }).doc;
  const b = { path: "a.txt", state: { doc } } as unknown as Buffer;
  let picker: PickerSource | null = null;
  const c = {
    files: {
      history: async () => [{ time: 1000, size: old.length }],
      historyText: async () => old,
    } as unknown as Files,
    ed: {
      current: () => b,
      edit: async (_p: string, ch: { from: number; to: number; insert: string }[]) => {
        if (editFails) {
          throw new Error("boom");
        }
        const next = ch.reduce((t, x) => t.slice(0, x.from) + x.insert + t.slice(x.to), current);
        log.push(`edit -> ${JSON.stringify(next)}`);
      },
      diffWith: (t: Text) => void log.push(`diffWith ${JSON.stringify(t.toString())}`),
    },
    say: (t: string) => void log.push(`say ${t}`),
    fail: (t: string) => void log.push(`fail ${t}`),
    setPicker: (p: PickerSource | null) => void (picker = p),
  } as unknown as Ctx;
  await fileCommands(c)
    .find((x) => x.id === "file.history")!
    .run();
  const pick = async (side: boolean) => {
    picker!.pick({ label: "x" }, 0, side);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { log, pick, picker: () => picker! };
}

test("Cmd/Ctrl+Enter restores the old text as an edit; Enter still only diffs", async () => {
  const h = await history("old text\n");
  expect(h.picker().footer).toContain("Cmd/Ctrl+Enter restore");
  await h.pick(true);
  expect(h.log[0]).toBe('edit -> "old text\\n"');
  expect(h.log.some((l) => l.startsWith("diffWith"))).toBe(false);
  expect(h.log[1]).toMatch(/^say Restored the save before .*: unsaved, u undoes it$/);

  const d = await history("old text\n");
  await d.pick(false);
  expect(d.log[0]).toBe('diffWith "old text\\n"');
  expect(d.log.some((l) => l.startsWith("edit"))).toBe(false);
});

test("a save with CRLF is restored with LF", async () => {
  const h = await history("one\r\ntwo\r\n");
  await h.pick(true);
  expect(h.log[0]).toBe('edit -> "one\\ntwo\\n"');
});

// A Ctx with a tree on `selected`; prompt answers with `answer` at once.
function setup(selected: { path: string; dir: boolean }, answer: string, dirty: string[] = []) {
  vi.stubGlobal("document", { activeElement: { closest: () => ({}) } }); // the tree has the focus
  const log: string[] = [];
  const c = {
    files: { duplicate: async (a: string, b: string) => void log.push(`duplicate ${a} -> ${b}`) } as unknown as Files,
    ed: { buffers: { dirty: () => dirty.map((path) => ({ path })) } },
    tree: { current: { selected: () => selected, reveal: async (p: string) => void log.push(`reveal ${p}`) } },
    say: (t: string) => void log.push(`say ${t}`),
    fail: (t: string) => void log.push(`fail ${t}`),
    prompt: (_t: string, _i: string, act: (s: string) => Promise<unknown>) => void act(answer),
  } as unknown as Ctx;
  const run = async () => {
    fileCommands(c)
      .find((x) => x.id === "file.duplicate")!
      .run();
    await new Promise((r) => setTimeout(r, 0));
    return log;
  };
  return run;
}

test("file.duplicate copies after the prompt and selects the copy", async () => {
  expect(await setup({ path: "src/a.go", dir: false }, "src/b.go")()).toEqual([
    "duplicate src/a.go -> src/b.go",
    "reveal src/b.go",
    'say Duplicated to "src/b.go"',
  ]);
});

test("file.duplicate with the same name does nothing", async () => {
  expect(await setup({ path: "a.go", dir: false }, "a.go")()).toEqual([]);
});

test("file.duplicate refuses folders and files with unsaved changes", async () => {
  expect(await setup({ path: "src", dir: true }, "x")()).toEqual(["fail Only files can be duplicated"]);
  expect(await setup({ path: "a.go", dir: false }, "b.go", ["a.go"])()).toEqual([
    'fail "a.go" has unsaved changes: save first (:w)',
  ]);
});

test("Enter diffs a CRLF save against the LF buffer, without stray \\r", async () => {
  const h = await history("one\r\ntwo\r\n");
  await h.pick(false);
  expect(h.log[0]).toBe('diffWith "one\\ntwo\\n"');
});

test("restoring a save that equals the buffer changes nothing", async () => {
  const h = await history("same\n", "same\n");
  await h.pick(true);
  expect(h.log).toEqual(["say Already identical to that save"]);
});

test("a failing restore is reported, not swallowed", async () => {
  const h = await history("old\n", "new\n", true);
  await h.pick(true);
  expect(h.log).toEqual(["fail boom"]);
});

// file.rename onto an existing target: rename fails once with "already exists", the picker asks before replacing.
async function renameOnto(from: string, to: string) {
  vi.stubGlobal("document", { activeElement: { closest: () => ({}) } });
  const log: string[] = [];
  let taken = true;
  let picker: PickerSource | null = null;
  const c = {
    files: {
      rename: async (a: string, b: string) => {
        if (taken) {
          throw new Error(`${b} already exists`);
        }
        log.push(`rename ${a} -> ${b}`);
      },
      trash: async (p: string) => void ((taken = false), log.push(`trash ${p}`)),
    } as unknown as Files,
    ed: { buffers: { dirty: () => [] }, moved: async (a: string, b: string | null) => void log.push(`moved ${a} -> ${b}`) },
    tree: { current: { selected: () => ({ path: from, dir: false }), reveal: async () => {}, focus: () => {} } },
    say: (t: string) => void log.push(`say ${t}`),
    fail: (t: string) => void log.push(`fail ${t}`),
    setPicker: (p: PickerSource | null) => void (picker = p),
    prompt: (_t: string, _i: string, act: (s: string) => Promise<unknown>) =>
      void act(to).catch((e) => log.push(`fail ${(e as Error).message}`)),
  } as unknown as Ctx;
  fileCommands(c)
    .find((x) => x.id === "file.rename")!
    .run();
  await new Promise((r) => setTimeout(r, 0));
  return { log, picker: () => picker };
}

test("file.rename onto an existing file asks, then trashes the old one and renames", async () => {
  const r = await renameOnto("a.md", "b.md");
  expect(r.log).toEqual([]);
  expect(r.picker()!.title).toContain('"b.md" already exists. Replace it?');
  r.picker()!.pick({ label: "x" }, 0);
  await new Promise((r) => setTimeout(r, 0));
  expect(r.log).toEqual([
    "trash b.md",
    "moved b.md -> null",
    "rename a.md -> b.md",
    "moved a.md -> b.md",
    'say Renamed to "b.md"',
  ]);
});

test("file.rename never offers to replace the source itself, a folder holding it or one inside it", async () => {
  for (const [from, to] of [
    ["a.md", "A.md"],
    ["sub/a.md", "sub"],
    ["sub", "sub/x"],
  ]) {
    const r = await renameOnto(from, to);
    expect(r.picker()).toBeNull();
    expect(r.log).toEqual([`fail ${to} already exists`]);
  }
});

test("tree drop moves a file into the target directory and refuses dirty buffers", async () => {
  const log: string[] = [];
  let dirty: { path: string }[] = [];
  fileCommands({
    files: {
      rename: async (from: string, to: string) => log.push(`rename ${from} -> ${to}`),
      trash: async () => {},
    } as unknown as Files,
    ed: {
      buffers: { dirty: () => dirty },
      moved: async (from: string, to: string | null) => log.push(`moved ${from} -> ${to}`),
    },
    tree: { current: { reveal: async (p: string) => log.push(`reveal ${p}`), focus: () => {} } },
    say: (m: string) => log.push(`say ${m}`),
    fail: (m: string) => log.push(`fail ${m}`),
    setPicker: () => {},
  } as unknown as Ctx);

  dropInTree("a.ts", "sub");
  await new Promise((r) => setTimeout(r, 0));
  expect(log).toEqual(["rename a.ts -> sub/a.ts", "moved a.ts -> sub/a.ts", "reveal sub/a.ts", 'say Moved to "sub/a.ts"']);

  log.length = 0;
  dirty = [{ path: "sub/a.ts" }];
  dropInTree("sub/a.ts", "");
  await new Promise((r) => setTimeout(r, 0));
  expect(log).toEqual(['fail "sub/a.ts" has unsaved changes: save first (:w)']);
});

test("folder drop onto a destination that already has a folder of that name refuses without trashing", async () => {
  const log: string[] = [];
  let trashed = false;
  let prompted = false;
  fileCommands({
    files: {
      rename: async () => {
        throw new Error("archive/docs already exists");
      },
      trash: async () => {
        trashed = true;
      },
    } as unknown as Files,
    ed: {
      buffers: { dirty: () => [] },
      moved: async () => {},
    },
    tree: { current: { reveal: async () => {}, focus: () => {} } },
    say: (m: string) => log.push(`say ${m}`),
    fail: (m: string) => log.push(`fail ${m}`),
    setPicker: () => {
      prompted = true;
    },
  } as unknown as Ctx);

  dropInTree("docs", "archive", true);
  await new Promise((r) => setTimeout(r, 0));
  expect(trashed).toBe(false);
  expect(prompted).toBe(false);
  expect(log).toEqual(["fail archive/docs already exists"]);
});

test("file drop onto a destination that already has a folder of that name refuses without trashing", async () => {
  const log: string[] = [];
  let trashed = false;
  let prompted = false;
  fileCommands({
    files: {
      list: async () => [{ name: "docs", dir: true }],
      rename: async () => {
        throw new Error("archive/docs already exists");
      },
      trash: async () => {
        trashed = true;
      },
    } as unknown as Files,
    ed: {
      buffers: { dirty: () => [] },
      moved: async () => {},
    },
    tree: { current: { reveal: async () => {}, focus: () => {} } },
    say: (m: string) => log.push(`say ${m}`),
    fail: (m: string) => log.push(`fail ${m}`),
    setPicker: () => {
      prompted = true;
    },
  } as unknown as Ctx);

  dropInTree("docs", "archive", false);
  await new Promise((r) => setTimeout(r, 0));
  expect(trashed).toBe(false);
  expect(prompted).toBe(false);
  expect(log).toEqual(["fail archive/docs already exists"]);
});

test("drop onto existing target refuses without trashing when files.list fails", async () => {
  const log: string[] = [];
  let trashed = false;
  let prompted = false;
  fileCommands({
    files: {
      list: async () => {
        throw new Error("list failed");
      },
      rename: async () => {
        throw new Error("archive/docs already exists");
      },
      trash: async () => {
        trashed = true;
      },
    } as unknown as Files,
    ed: {
      buffers: { dirty: () => [] },
      moved: async () => {},
    },
    tree: { current: { reveal: async () => {}, focus: () => {} } },
    say: (m: string) => log.push(`say ${m}`),
    fail: (m: string) => log.push(`fail ${m}`),
    setPicker: () => {
      prompted = true;
    },
  } as unknown as Ctx);

  dropInTree("docs", "archive", false);
  await new Promise((r) => setTimeout(r, 0));
  expect(trashed).toBe(false);
  expect(prompted).toBe(false);
  expect(log).toEqual(["fail archive/docs already exists"]);
});

test("file.save captures paneId and buffer before formatting so tab switches do not retarget cleanup or save", async () => {
  const log: string[] = [];
  const bufA = { path: "a.cpp" } as unknown as Buffer;
  const bufB = { path: "b.cpp" } as unknown as Buffer;
  let current = bufA;
  const c = {
    ed: {
      active: 2,
      current: () => current,
      currentTab: () => undefined,
      format: async (force: boolean, paneId: number, target: Buffer) => {
        log.push(`format force=${force} pane=${paneId} buf=${target.path}`);
        current = bufB;
        return "external";
      },
      cleanup: (paneId: number, target: Buffer) => log.push(`cleanup pane=${paneId} buf=${target.path}`),
      emit: () => log.push("emit"),
      buffers: { save: async (b: Buffer, force: boolean) => log.push(`save ${b.path} force=${force}`) },
    },
    say: (m: string) => log.push(`say ${m}`),
    fail: (m: string) => log.push(`fail ${m}`),
  } as unknown as Ctx;

  await fileCommands(c)
    .find((x) => x.id === "file.save")!
    .run("");
  expect(log).toEqual([
    "format force=false pane=2 buf=a.cpp",
    "cleanup pane=2 buf=a.cpp",
    "save a.cpp force=false",
    'say "a.cpp" written',
    "emit",
  ]);
});

test(":wq closes the pane it saved, not the one active when the save finishes", async () => {
  const closed: [boolean, number | undefined][] = [];
  let active = 1;
  const b = { path: "a.ts" };
  const c = {
    files: {} as unknown as Files,
    ed: {
      get active() {
        return active;
      },
      current: () => b,
      currentTab: () => undefined,
      format: async () => {
        active = 2; // the user clicks the other split while the formatter runs
        return "none";
      },
      cleanup: () => {},
      buffers: { save: async () => {}, dirty: () => [] },
      emit: () => {},
    },
    tree: { current: { reveal: async () => {}, focus: () => {} } },
    say: () => {},
    fail: (m: string) => {
      throw new Error(m);
    },
    setPicker: () => {},
    closePane: async (force: boolean, id = active) => void closed.push([force, id]),
  } as unknown as Ctx;
  await fileCommands(c)
    .find((x) => x.id === "file.saveClose")!
    .run(undefined);
  expect(closed).toEqual([[false, 1]]);
});

test("file.reveal reports an error and skips files.reveal in remote mode", async () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const revealed: string[] = [];
  const failed: string[] = [];
  const c = {
    files: {
      reveal: async (p: string) => void revealed.push(p),
    } as unknown as Files,
    ed: { current: () => ({ path: "a.ts" }) },
    tree: { current: { selected: () => "a.ts" } },
    say: () => {},
    fail: (m: string) => void failed.push(m),
    setPicker: () => {},
    closePane: async () => {},
  } as unknown as Ctx;

  await fileCommands(c)
    .find((x) => x.id === "file.reveal")!
    .run();
  expect(revealed).toEqual([]);
  expect(failed).toEqual(["Not available in remote mode"]);
});

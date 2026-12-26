import { describe, expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { Buffers, diff, diffSide, isDiffPair, isDirty, isVirtual, parseRev, revSides } from "../buffers";
import type { Files } from "../backend";

// In-memory Files with the same conflict rule as Go's WriteText.
function fakeFiles(init: Record<string, string>) {
  const disk = new Map(Object.entries(init).map(([p, c]) => [p, { content: c, mtime: 1 }]));
  let clock = 1;
  const swaps = new Map<string, string>();
  const files: Files = {
    list: async () => [],
    find: async () => [],
    grep: () => ({ done: Promise.resolve(null), cancel() {} }),
    create: async () => {},
    runCommand: async () => ({ code: 0, output: "", timedOut: false }),
    writeNew: async () => {},
    rename: async () => {},
    duplicate: async () => {},
    trash: async () => {},
    reveal: async () => {},
    gitBranch: async () => "",
    gitHead: async () => ({ text: "", tracked: false }),
    gitBlame: async () => null,
    gitIndex: async () => ({ text: "", tracked: false }),
    gitStage: async () => ({ text: "", tracked: false }),
    gitApplyHunk: async () => {},
    gitStatus: async () => ({}),
    gitDetailedStatus: async () => [],
    gitStageFile: async () => {},
    gitUnstageFile: async () => {},
    gitDiscardFile: async () => {},
    gitStageAll: async () => {},
    gitUnstageAll: async () => {},
    gitCommit: async () => {},
    gitStashes: async () => [],
    gitStashPush: async () => {},
    gitStashPop: async () => {},
    gitStashApply: async () => {},
    gitStashDrop: async () => {},
    gitPush: async () => {},
    gitBranches: async () => [],
    gitCheckout: async () => {},
    gitCreateBranch: async () => {},
    gitBrowseURL: async () => "",
    gitPull: async () => {},
    gitFetch: async () => {},
    gitRebase: async () => {},
    gitLog: async () => [],
    gitFileLog: async () => [],
    gitLineLog: async () => [],
    gitCommitURL: async () => "",
    gitCommitFiles: async () => [],
    gitFileAt: async () => ({ text: "", tracked: false }),
    gitSnapshot: async () => "",
    gitChangedSince: async () => [],
    gitRestoreFile: async () => {},
    swapWrite: async (path, text) => void swaps.set(path, text),
    swapDiscard: async () => {},
    swapRemove: async (path) => void swaps.delete(path),
    swaps: async () => [...swaps].map(([path, text]) => ({ path, text })),
    history: async () => [],
    historyText: async () => "",
    previewTrusted: async () => false,
    previewTrust: async () => {},
    previewStart: async () => "",
    preview: async () => ({ text: "", more: false }),
    readText: async (path) => {
      const f = disk.get(path);
      if (!f) {
        throw new Error(`open /x/${path}: no such file or directory`);
      }
      return { path, ...f };
    },
    writeText: async (path, content, expected) => {
      if ((disk.get(path)?.mtime ?? 0) !== expected) {
        throw new Error("file changed on disk");
      }
      disk.set(path, { content, mtime: ++clock });
      return clock;
    },
  };
  const touch = (path: string, content: string) => disk.set(path, { content, mtime: ++clock });
  return { files, disk, touch, swaps };
}

const make = (init: Record<string, string>) => {
  const f = fakeFiles(init);
  return { ...f, bufs: new Buffers(f.files, async (_p, doc) => EditorState.create({ doc })) };
};
const edit = (s: EditorState, text: string) => s.update({ changes: { from: 0, insert: text } }).state;

describe("Buffers", () => {
  test("dropIdle forgets clean closed buffers, keeps dirty, used and virtual ones", async () => {
    const { bufs } = make({ "a.go": "a", "b.go": "b", "c.go": "c", "d.go": "d" });
    const [a, b, c] = await Promise.all(["a.go", "b.go", "c.go"].map((p) => bufs.open(p)));
    await bufs.open("d.go");
    const v = await bufs.virtual("docs://x", "doc");
    // a commit's side is virtual (read-only), but it is one buffer per commit: it may go
    await bufs.virtual("rev://abc1234/b.ts", "old");
    b.state = edit(b.state, "dirty ");
    const gone = bufs.dropIdle(["a.go", "b.go", "c.go", "docs://x", "rev://abc1234/b.ts"], (x) => x === c);
    expect(gone.map((x) => x.path)).toEqual(["a.go", "rev://abc1234/b.ts"]);
    expect(bufs.get("a.go")).toBeUndefined();
    expect(bufs.get("b.go")).toBe(b);
    expect(bufs.get("c.go")).toBe(c);
    // not named, not touched
    expect(bufs.get("d.go")).toBeDefined();
    expect(bufs.get("docs://x")).toBe(v);
    expect(bufs.get("rev://abc1234/b.ts")).toBeUndefined();
    expect(a).toBeDefined();
  });

  test("a CRLF file stays CRLF: the doc holds LF, save writes the file's ending back", async () => {
    const { bufs, disk, touch } = make({ "w.txt": "a\r\nb\r\n" });
    const b = await bufs.open("w.txt");
    expect(b.state.doc.toString()).toBe("a\nb\n");
    expect(b.eol).toBe("\r\n");
    b.state = edit(b.state, "x");
    await bufs.save(b);
    expect(disk.get("w.txt")?.content).toBe("xa\r\nb\r\n");
    touch("w.txt", "xa\r\nb\r\n"); // same text, new mtime: still clean
    expect(await bufs.checkDisk(b)).toEqual({ kind: "same" });
  });

  test("saveDirty writes only the dirty buffers and returns them", async () => {
    const { bufs, disk } = make({ "a.go": "a", "b.go": "b" });
    const [a] = await Promise.all([bufs.open("a.go"), bufs.open("b.go")]);
    a.state = edit(a.state, "x");
    expect(await bufs.saveDirty()).toEqual([a]);
    expect(disk.get("a.go")).toEqual({ content: "xa", mtime: 2 });
    expect(disk.get("b.go")?.mtime).toBe(1);
    expect(bufs.dirty()).toEqual([]);
    expect(await bufs.saveDirty()).toEqual([]);
  });

  test("open reads once, edits mark dirty, save clears it", async () => {
    const { bufs, disk } = make({ "a.go": "x" });
    const b = await bufs.open("a.go");
    expect(await bufs.open("a.go")).toBe(b);
    expect(isDirty(b)).toBe(false);
    b.state = edit(b.state, "y");
    expect(bufs.dirty()).toEqual([b]);
    await bufs.save(b);
    expect(disk.get("a.go")?.content).toBe("yx");
    expect(isDirty(b)).toBe(false);
    await bufs.save(b); // mtime was updated, so a second save is no conflict
    // a file that is not on disk yet is dirty even while empty, and the save clears that too
    b.pendingCreate = true;
    expect(isDirty(b)).toBe(true);
    await bufs.save(b);
    expect(isDirty(b)).toBe(false);
  });

  test("external change is a conflict, force overwrites", async () => {
    const { bufs, disk, touch } = make({ "a.go": "x" });
    const b = await bufs.open("a.go");
    touch("a.go", "theirs");
    b.state = edit(b.state, "mine ");
    await expect(bufs.save(b)).rejects.toThrow("file changed on disk");
    expect(disk.get("a.go")?.content).toBe("theirs");
    await bufs.save(b, true);
    expect(disk.get("a.go")?.content).toBe("mine x");
  });

  test("missing file opens empty and is created on save", async () => {
    const { bufs, disk } = make({});
    const b = await bufs.open("new.txt");
    expect(b.state.doc.toString()).toBe("");
    b.state = edit(b.state, "hi");
    await bufs.save(b);
    expect(disk.get("new.txt")?.content).toBe("hi");
  });

  test("load drops unsaved changes", async () => {
    const { bufs } = make({ "a.go": "x" });
    const b = await bufs.open("a.go");
    b.state = edit(b.state, "y");
    const fresh = await bufs.load("a.go");
    expect(fresh.state.doc.toString()).toBe("x");
    expect(bufs.dirty()).toEqual([]);
  });

  test("checkDisk: own save is same, clean reloads, dirty conflicts, matching dirty turns clean", async () => {
    const { bufs, disk, touch } = make({ "a.go": "x" });
    const b = await bufs.open("a.go");
    b.state = edit(b.state, "y");
    await bufs.save(b);
    expect(await bufs.checkDisk(b)).toEqual({ kind: "same" });

    touch("a.go", "theirs");
    expect(await bufs.checkDisk(b)).toEqual({ kind: "reload", content: "theirs", mtime: disk.get("a.go")!.mtime });

    b.state = edit(b.state, "z");
    expect(await bufs.checkDisk(b)).toEqual({ kind: "conflict" });

    touch("a.go", b.state.doc.toString());
    expect(await bufs.checkDisk(b)).toEqual({ kind: "same" });
    expect(isDirty(b)).toBe(false);
    await bufs.save(b); // mtime was taken over, so no conflict
  });

  test("checkDisk: deleted file, and a new buffer that never was on disk", async () => {
    const { bufs, disk } = make({ "a.go": "x" });
    const b = await bufs.open("a.go");
    disk.delete("a.go");
    expect(await bufs.checkDisk(b)).toEqual({ kind: "deleted" });
    expect(await bufs.checkDisk(await bufs.open("new.go"))).toEqual({ kind: "same" });
  });
});

test("backUp writes the swaps at once and returns the unsaved buffers no swap holds", async () => {
  const { bufs, swaps } = make({ "a.go": "x", "/lib/b.go": "y" });
  const a = await bufs.open("a.go"),
    lib = await bufs.open("/lib/b.go");
  expect(await bufs.backUp()).toEqual([]);
  a.state = edit(a.state, "1");
  expect(await bufs.backUp()).toEqual([]);
  expect(swaps).toEqual(new Map([["a.go", "1x"]]));
  lib.state = edit(lib.state, "2");
  expect(await bufs.backUp()).toEqual([lib]);
});

test("syncSwaps: dirty buffers keep their text in a swap, clean ones lose it", async () => {
  const { bufs, swaps } = make({ "a.go": "x", "b.go": "y" });
  const a = await bufs.open("a.go"),
    b = await bufs.open("b.go");
  await bufs.syncSwaps();
  expect(swaps.size).toBe(0); // nothing unsaved

  a.state = edit(a.state, "1");
  await bufs.syncSwaps();
  expect(swaps).toEqual(new Map([["a.go", "1x"]]));

  swaps.set("a.go", "stale"); // not written again while the text stays the same
  await bufs.syncSwaps();
  expect(swaps.get("a.go")).toBe("stale");
  a.state = edit(a.state, "2");
  await bufs.syncSwaps();
  expect(swaps.get("a.go")).toBe("21x");

  b.state = edit(b.state, "3");
  await bufs.syncSwaps();
  await bufs.save(a);
  await bufs.syncSwaps();
  expect(swaps).toEqual(new Map([["b.go", "3y"]])); // :w drops the swap

  bufs.drop("b.go"); // renamed or trashed: its swap goes too
  await bufs.syncSwaps();
  expect(swaps.size).toBe(0);
});

test("syncSwaps: a restored swap goes once the buffer is saved", async () => {
  const { bufs, swaps } = make({ "a.go": "x" });
  swaps.set("a.go", "from last time");
  const a = await bufs.open("a.go");
  a.state = edit(a.state, "restored ");
  bufs.adoptSwap(a);
  await bufs.save(a);
  await bufs.syncSwaps();
  expect(swaps.size).toBe(0);
});

test("syncSwaps: a swap that fails to write is tried again", async () => {
  const { bufs, swaps, files } = make({ "a.go": "x" });
  const a = await bufs.open("a.go");
  a.state = edit(a.state, "1");
  const write = files.swapWrite;
  files.swapWrite = async () => {
    throw new Error("disk full");
  };
  await expect(bufs.syncSwaps()).rejects.toThrow("disk full");
  files.swapWrite = write;
  await bufs.syncSwaps();
  expect(swaps.get("a.go")).toBe("1x");
});

test("diff replaces only the changed middle", () => {
  expect(diff("abcXdef", "abcYYdef")).toEqual({ from: 3, to: 4, insert: "YY" });
  expect(diff("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
  expect(diff("", "new")).toEqual({ from: 0, to: 0, insert: "new" });
  expect(diff("same", "same")).toEqual({ from: 4, to: 4, insert: "" });
});

test("head:// virtual buffer loads text from gitHead and is marked virtual", async () => {
  const { bufs, files } = make({ "hello.go": "world" });
  files.gitHead = async (p: string) => {
    if (p === "hello.go") {
      return { text: "hello original", tracked: true };
    }
    return { text: "", tracked: false };
  };
  const b = await bufs.open("head://hello.go");
  expect(b.path).toBe("head://hello.go");
  expect(b.state.doc.toString()).toBe("hello original");
  // Cannot be saved
  await expect(bufs.save(b)).rejects.toThrow();
});

test("idx:// virtual buffer loads the staged text; an untracked file gives an empty buffer", async () => {
  const { bufs, files } = make({ "a.go": "work" });
  files.gitIndex = async (p: string) => (p === "a.go" ? { text: "staged", tracked: true } : { text: "", tracked: false });
  const b = await bufs.open("idx://a.go");
  expect(b.state.doc.toString()).toBe("staged");
  await expect(bufs.save(b)).rejects.toThrow();
  expect((await bufs.open("idx://new.go")).state.doc.toString()).toBe("");
});

test("stage:// virtual buffers load ours and theirs; a missing stage is empty; all are read-only", async () => {
  const { bufs, files } = make({ "a.go": "work" });
  files.gitStage = async (p: string, n: number) =>
    p === "a.go" && n !== 1 ? { text: n === 2 ? "ours" : "theirs", tracked: true } : { text: "", tracked: false };
  const ours = await bufs.open("stage://2/a.go");
  expect(ours.state.doc.toString()).toBe("ours");
  expect((await bufs.open("stage://3/a.go")).state.doc.toString()).toBe("theirs");
  expect((await bufs.open("stage://1/a.go")).state.doc.toString()).toBe("");
  await expect(bufs.save(ours)).rejects.toThrow();
  expect(diffSide("stage://2/a.go")).toEqual({ real: "a.go", side: "OURS", stage: 2 });
  expect(diffSide("stage://3/x/b.go")).toMatchObject({ real: "x/b.go", side: "THEIRS" });
  // a path that only starts like a stage is a head side of a file named 2/a.go
  expect(diffSide("head://2/a.go")).toEqual({ real: "2/a.go", side: "HEAD" });
  expect(diffSide("stage://4/a.go")).toBeNull();
  expect(diffSide("head://a\nb.go")).toMatchObject({ real: "a\nb.go", side: "HEAD" });
});

test("isDiffPair: a snapshot and its file, never two snapshots", () => {
  expect(isDiffPair("idx://a.go", "a.go")).toBe(true);
  expect(isDiffPair("a.go", "head://a.go")).toBe(true);
  expect(isDiffPair("idx://a.go", "head://a.go")).toBe(false);
  expect(isDiffPair("idx://a.go", "b.go")).toBe(false);
  expect(isDiffPair("stage://2/a.go", "a.go")).toBe(true);
  expect(isDiffPair("stage://3/a.go", "stage://2/a.go")).toBe(false);
});

describe("plain (a line too long to highlight)", () => {
  test("is set on load and on reload, not for normal files", async () => {
    const { bufs, touch } = make({ "long.json": "x".repeat(20_001), "a.go": "package a\n" });
    expect((await bufs.open("long.json")).plain).toBe(true);
    expect((await bufs.open("a.go")).plain).toBe(false);
    touch("long.json", "short\n");
    const b = bufs.get("long.json")!;
    expect(await bufs.checkDisk(b)).toMatchObject({ kind: "reload" });
    expect(b.plain).toBe(false);
  });
});

test("two concurrent opens of one path share a single buffer and read", async () => {
  const f = fakeFiles({ "big.go": "package big\n" });
  const read = f.files.readText;
  let reads = 0;
  f.files.readText = async (path) => {
    reads++;
    await new Promise((r) => setTimeout(r, 10));
    return read(path);
  };
  const bufs = new Buffers(f.files, async (_p, doc) => EditorState.create({ doc }));
  const [a, b] = await Promise.all([bufs.open("big.go"), bufs.open("big.go")]);
  expect(a).toBe(b);
  expect(reads).toBe(1);
});

test("sideText reads the snapshot again after the index changed", async () => {
  const { bufs, files } = make({ "a.go": "work" });
  let staged = "one";
  files.gitIndex = async () => ({ text: staged, tracked: true });
  expect(await bufs.sideText("idx://a.go")).toBe("one");
  staged = "two";
  expect(await bufs.sideText("idx://a.go")).toBe("two");
});

test("a commit's file: both sides, rename, pairing", () => {
  expect(revSides("abc1234", { path: "b.ts", oldPath: "a.ts" })).toEqual({
    left: "rev://abc1234^/a.ts",
    right: "rev://abc1234/b.ts",
  });
  expect(parseRev("rev://abc1234^/dir/a.ts")).toEqual({ rev: "abc1234^", file: "dir/a.ts" });
  // git prints a name with a line terminator NUL-delimited, so it can reach the path
  expect(parseRev("rev://abc1234^/a\nb.ts")).toEqual({ rev: "abc1234^", file: "a\nb.ts" });
  // the opener names the pair: a rename's two names would never meet on their own
  const pairs = new Map([
    ["rev://abc1234^/a.ts", "rev://abc1234/b.ts"],
    ["rev://abc1234/b.ts", "rev://abc1234^/a.ts"],
  ]);
  expect(isDiffPair("rev://abc1234^/a.ts", "rev://abc1234/b.ts", pairs)).toBe(true);
  expect(isDiffPair("rev://abc1234^/a.ts", "rev://abc1234/b.ts")).toBe(false);
  // two files of one commit are no pair, even side by side
  expect(isDiffPair("rev://abc1234^/a.ts", "rev://abc1234/c.ts", pairs)).toBe(false);
  expect(isDiffPair("rev://abc1234/b.ts", "b.ts", pairs)).toBe(false);
  expect(isVirtual("rev://abc1234/b.ts")).toBe(true);
});

test("a rev:// side the commit does not have loads empty", async () => {
  const files = { gitFileAt: async () => ({ tracked: false, text: "" }) } as unknown as Files;
  const bufs = new Buffers(files, async (_p, doc) => EditorState.create({ doc }));
  expect((await bufs.open("rev://abc1234^/new.ts")).state.doc.toString()).toBe("");
});

test("backUp counts a buffer typed into during the swap write as not backed up", async () => {
  const { bufs, swaps } = make({ "a.go": "x" });
  const a = await bufs.open("a.go");
  a.state = edit(a.state, "1");
  const set = swaps.set.bind(swaps);
  swaps.set = (k, v) => {
    a.state = edit(a.state, "2");
    return set(k, v);
  };
  expect(await bufs.backUp()).toEqual([a]);
});

test("saveDirty rejects when a buffer is typed into while saving", async () => {
  const { bufs, disk } = make({ "a.go": "x" });
  const a = await bufs.open("a.go");
  a.state = edit(a.state, "1");
  const set = disk.set.bind(disk);
  disk.set = (k, v) => {
    a.state = edit(a.state, "2");
    return set(k, v);
  };
  await expect(bufs.saveDirty()).rejects.toThrow("changed while saving");
});

test("autoSave writes settled files only, and skips new, held and conflicting ones", async () => {
  const { bufs, disk } = make({ "a.txt": "a", "held.txt": "h", "conflict.txt": "c" });
  const type = async (path: string) => {
    const b = await bufs.open(path);
    b.state = b.state.update({ changes: { from: 0, insert: "x" } }).state;
    return b;
  };
  const a = await type("a.txt");
  await type("held.txt");
  const c = await type("conflict.txt");
  disk.set("conflict.txt", { content: "theirs", mtime: 99 });
  const held = (p: string) => p === "held.txt";
  expect(await bufs.autoSave(held, true)).toBe(0); // first look: may still be typing
  await expect(bufs.autoSave(held, true)).rejects.toThrow("changed on disk");
  // The unchanged conflicting buffer is skipped on subsequent autoSave calls instead of failing repeatedly.
  expect(await bufs.autoSave(held, true)).toBe(0);
  expect(disk.get("a.txt")?.content).toBe("xa");
  expect(disk.get("held.txt")?.content).toBe("h");
  expect(disk.get("conflict.txt")?.content).toBe("theirs");
  expect(isDirty(a)).toBe(false);
  expect(isDirty(c)).toBe(true);
});

test("autoSave retries after a transient save error", async () => {
  const { files, disk } = fakeFiles({ "a.txt": "a" });
  const origWrite = files.writeText;
  let failOnce = true;
  files.writeText = async (path, content, expected) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("connection lost");
    }
    return origWrite(path, content, expected);
  };
  const bufs = new Buffers(files, async (_p, doc) => EditorState.create({ doc }));
  const b = await bufs.open("a.txt");
  b.state = edit(b.state, "x");
  expect(await bufs.autoSave(() => false, true)).toBe(0);
  await expect(bufs.autoSave(() => false, true)).rejects.toThrow("connection lost");
  expect(await bufs.autoSave(() => false, true)).toBe(1);
  expect(disk.get("a.txt")?.content).toBe("xa");
  expect(isDirty(b)).toBe(false);
});

test("a save started while another is writing does not read as changed on disk", async () => {
  const { bufs, disk } = make({ "a.txt": "a" });
  const b = await bufs.open("a.txt");
  b.state = edit(b.state, "x");
  const first = bufs.save(b);
  b.state = edit(b.state, "y");
  await Promise.all([first, bufs.save(b)]);
  expect(disk.get("a.txt")?.content).toBe("yxa");
  expect(isDirty(b)).toBe(false);
});

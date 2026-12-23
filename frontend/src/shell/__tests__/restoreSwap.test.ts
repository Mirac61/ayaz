import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import type { Editors } from "../editors";
import { nativeActivation, previewKindForPath, restoreSwap } from "../Workbench";

function makeFakeEditors(slowPath: string, docs: Record<string, string>) {
  const buffersMap = new Map<string, { path: string; state: EditorState }>();
  const adopted: string[] = [];
  let releaseSlow!: () => void;
  let openSeq = 0;
  let shownPath = "";

  const load = async (path: string) => {
    if (path === slowPath && !buffersMap.has(path)) {
      await new Promise<void>((r) => {
        releaseSlow = r;
      });
    }
    let buf = buffersMap.get(path);
    if (!buf) {
      buf = { path, state: EditorState.create({ doc: docs[path] ?? "" }) };
      buffersMap.set(path, buf);
    }
    return buf;
  };

  const ed = {
    buffers: {
      get: (path: string) => buffersMap.get(path),
      open: load,
      adoptSwap: (b: { path: string }) => {
        adopted.push(b.path);
      },
    },
    open: async (path: string) => {
      const seq = ++openSeq;
      await load(path);
      if (seq !== openSeq) {
        return null;
      }
      shownPath = path;
      return 1;
    },
    edit: async (path: string, changes: { from: number; to: number; insert: string }[]) => {
      const b = await load(path);
      b.state = b.state.update({ changes }).state;
      return b;
    },
  } as unknown as Editors;

  return {
    ed,
    buffersMap,
    adopted,
    releaseSlow: () => releaseSlow(),
    shown: () => shownPath,
  };
}

test("restoreSwap applies and adopts both swaps when overlapping restores supersede the first open", async () => {
  const fake = makeFakeEditors("a.ts", { "a.ts": "disk a", "b.ts": "disk b" });

  const first = restoreSwap(fake.ed, "a.ts", "swap a");
  await new Promise((r) => setTimeout(r, 0));
  const second = restoreSwap(fake.ed, "b.ts", "swap b");
  fake.releaseSlow();

  await Promise.all([first, second]);
  expect(fake.buffersMap.get("a.ts")?.state.doc.toString()).toBe("swap a");
  expect(fake.buffersMap.get("b.ts")?.state.doc.toString()).toBe("swap b");
  expect(fake.adopted).toEqual(expect.arrayContaining(["a.ts", "b.ts"]));
  expect(fake.shown()).toBe("b.ts");
});

test("restoreSwap still restores and adopts the swap when opening another file supersedes it", async () => {
  const fake = makeFakeEditors("a.ts", { "a.ts": "disk a", "other.ts": "other" });

  const restore = restoreSwap(fake.ed, "a.ts", "swap a");
  await new Promise((r) => setTimeout(r, 0));
  const other = fake.ed.open("other.ts");
  fake.releaseSlow();

  const [, opened] = await Promise.all([restore, other]);
  expect(opened).toBe(1);
  expect(fake.buffersMap.get("a.ts")?.state.doc.toString()).toBe("swap a");
  expect(fake.adopted).toEqual(["a.ts"]);
  expect(fake.shown()).toBe("other.ts");
});

test("restoreSwap marks a swap for a file that is not on disk as a creation", async () => {
  const fake = makeFakeEditors("never", {});
  await restoreSwap(fake.ed, "new.ts", "");
  const b = fake.buffersMap.get("new.ts") as unknown as { mtime?: number; pendingCreate?: boolean };
  expect(b.mtime).toBeUndefined();
  expect(b.pendingCreate).toBe(true);
});

test("Space on a native button or summary is left to the browser", () => {
  const button = { closest: () => ({}) } as unknown as Element;
  const div = { closest: () => null } as unknown as Element;
  expect(nativeActivation(button, "<Space>")).toBe(true);
  expect(nativeActivation(button, "Enter")).toBe(false);
  expect(nativeActivation(div, "<Space>")).toBe(false);
  expect(nativeActivation(null, "<Space>")).toBe(false);
  const summary = elementOf("summary");
  expect(nativeActivation(summary, "<Space>")).toBe(true);
});

// matches closest() the way an element of that tag would
function elementOf(tag: string): Element {
  return { closest: (selector: string) => (selector.split(", ").includes(tag) ? {} : null) } as unknown as Element;
}

test("previewKindForPath treats .svg and .html extensions case-insensitively", () => {
  expect(previewKindForPath("drawing.svg")).toBe("svg");
  expect(previewKindForPath("drawing.SVG")).toBe("svg");
  expect(previewKindForPath("index.HTML")).toBe("html");
  expect(previewKindForPath("notes.md")).toBe("markdown");
  expect(previewKindForPath(undefined)).toBe("markdown");
});

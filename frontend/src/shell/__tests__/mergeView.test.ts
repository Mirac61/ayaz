import { expect, test } from "vitest";
import { toggleMergeView, type MergeViewDeps } from "../mergeView";

function deps(over: Partial<MergeViewDeps> & { conflict?: boolean } = {}) {
  const log: string[] = [];
  const d: MergeViewDeps = {
    isOpen: () => false,
    closeSides: async () => void log.push("close"),
    stage: async (n) => ({ tracked: over.conflict !== false && n !== 1 }),
    fail: (m) => void log.push(`fail ${m}`),
    showFile: async () => void log.push("show"),
    openSide: (p, before) => void log.push(`${before ? "left" : "right"} ${p}`),
    ...over,
  };
  return { d, log };
}

test("without a conflict it says so and opens nothing", async () => {
  const { d, log } = deps({ conflict: false });
  await toggleMergeView("a.go", d);
  expect(log).toEqual(["fail No merge conflict in a.go"]);
});

test("with a conflict ours opens on the left and theirs on the right", async () => {
  const { d, log } = deps();
  await toggleMergeView("src/a.go", d);
  expect(log).toEqual(["close", "show", "left stage://2/src/a.go", "right stage://3/src/a.go"]);
});

test("a side deleted by one party still counts as a conflict", async () => {
  const { d, log } = deps({ stage: async (n) => ({ tracked: n === 3 }) });
  await toggleMergeView("a.go", d);
  expect(log).toContain("right stage://3/a.go");
});

test("called again it closes the sides and does not ask git", async () => {
  const { d, log } = deps({ isOpen: () => true, stage: async () => Promise.reject(new Error("asked")) });
  await toggleMergeView("a.go", d);
  expect(log).toEqual(["close"]);
});

test("a git error is not reported as no conflict", async () => {
  const { d } = deps({ stage: async () => Promise.reject(new Error("git missing")) });
  await expect(toggleMergeView("a.go", d)).rejects.toThrow("git missing");
});

import { pickFilePane } from "../mergeView";

test("pickFilePane: the focused pane if it shows the file, then any pane that shows it, then a background tab", () => {
  const shows = (ids: number[]) => (id: number) => ids.includes(id);
  // layout Z(1) | Y(2) | W(4); Y shows the file, Z only has it as a tab
  expect(pickFilePane([1, 2, 4], 2, shows([2]), shows([1, 2]))).toBe(2);
  // the focus went to a neighbour that shows something else (the closed HEAD pane was 3)
  expect(pickFilePane([1, 2, 4], 4, shows([2]), shows([1, 2]))).toBe(2);
  // the file is in two panes and the focus is on the second
  expect(pickFilePane([1, 2], 2, shows([1, 2]), shows([1, 2]))).toBe(2);
  // only a background tab holds it
  expect(pickFilePane([1, 4], 4, shows([]), shows([1]))).toBe(1);
  // a pane that is no longer in the layout is not chosen
  expect(pickFilePane([1, 4], 3, shows([3]), shows([3]))).toBe(3);
  expect(pickFilePane([1, 4], 3, shows([1]), shows([1]))).toBe(1);
});

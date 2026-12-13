import { describe, expect, test } from "vitest";
import { cursorAfter, rowKey, type HistRow } from "../GitHistory";

const at = (hash: string): HistRow => ({ kind: "commit", commit: { hash } as HistRow["commit"], index: 0 });
const file = (hash: string, path: string): HistRow => ({
  kind: "file",
  commit: { hash } as HistRow["commit"],
  index: 0,
  file: { path } as never,
});

describe("history rows", () => {
  test("rowKey tells a commit from its files", () => {
    expect(rowKey(at("a"))).toBe("c:a");
    expect(rowKey(file("a", "x.ts"))).toBe("f:a:x.ts");
  });

  test("cursorAfter follows the row when files open above it", () => {
    const before = [at("a"), at("b")];
    const after = [at("a"), file("a", "x.ts"), at("b")];
    expect(cursorAfter(before, after, 1)).toBe(2);
  });

  test("cursorAfter keeps the commit when its file is collapsed", () => {
    expect(cursorAfter([at("a"), file("a", "x.ts"), at("b")], [at("a"), at("b")], 1)).toBe(0);
  });

  test("cursorAfter clamps when the row is gone", () => {
    expect(cursorAfter([at("a"), at("b")], [at("c")], 1)).toBe(0);
  });
});

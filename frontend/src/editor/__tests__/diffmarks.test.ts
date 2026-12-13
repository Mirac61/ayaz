import { expect, test } from "vitest";
import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import { lineMap } from "../diffmarks";

const t = (s: string) => Text.of(s.split("\n"));
const map = (a: string, b: string) => lineMap(Chunk.build(t(a), t(b)), t(a), t(b));

test("a changed, an inserted and a deleted line", () => {
  // A: a b c d e f g h i, B: a B c d NEW e f g i (b changed, NEW inserted, h deleted)
  const { a, b } = map("a\nb\nc\nd\ne\nf\ng\nh\ni", "a\nB\nc\nd\nNEW\ne\nf\ng\ni");
  expect(a).toEqual([1, 2, 3, 4, 6, 7, 8, 8, 9]);
  expect(b).toEqual([1, 2, 3, 4, 4, 5, 6, 7, 9]);
});

test("equal texts map to themselves", () => {
  const { a, b } = map("a\nb\nc\n", "a\nb\nc\n");
  expect(a).toEqual([1, 2, 3, 4]);
  expect(b).toEqual([1, 2, 3, 4]);
});

test("an empty side A (a new file) points every line of B at line 1", () => {
  expect(map("", "a\nb\nc").b).toEqual([1, 1, 1]);
});

test("an insertion at the top and a deletion at the end", () => {
  expect(map("a\nb", "x\ny\na\nb").b).toEqual([1, 1, 1, 2]);
  expect(map("a\nb\nc", "a\nb").a).toEqual([1, 2, 2]);
});

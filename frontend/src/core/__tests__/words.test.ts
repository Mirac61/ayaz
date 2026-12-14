import { Text } from "@codemirror/state";
import { expect, test, vi } from "vitest";
import { countWords, selectionSize, WordCounts } from "../words";

test("words are runs of non-space, across lines", () => {
  expect(countWords(Text.of(["", "  one two", "three\tfour  ", ""]))).toBe(4);
  expect(countWords(Text.of([""]))).toBe(0);
});

test("the count is kept for one document value", () => {
  const doc = Text.of(["a b"]);
  expect(countWords(doc)).toBe(2);
  expect(countWords(doc)).toBe(2);
  expect(countWords(doc.replace(3, 3, Text.of([" c"])))).toBe(3);
});

test("a very big document is not counted", () => {
  expect(countWords(Text.of(["word ".repeat(120_000)]))).toBeNull();
});

test("WordCounts keeps the last count while typing and recounts once typing pauses", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const words = new WordCounts(() => changes.push(1));
    const first = Text.of(["one two"]);
    expect(words.count("a.md", first)).toBe(2);
    expect(changes).toHaveLength(0);

    const edited = first.replace(first.length, first.length, Text.of([" three"]));
    expect(words.count("a.md", edited)).toBe(2); // not rescanned during typing
    vi.advanceTimersByTime(299);
    expect(changes).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(changes).toHaveLength(1);
    expect(words.count("a.md", edited)).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});

test("WordCounts counts a newly shown file at once and forgets a cleared one", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const words = new WordCounts(() => changes.push(1));
    expect(words.count("a.md", Text.of(["one"]))).toBe(1);
    expect(words.count("b.md", Text.of(["one two"]))).toBe(2);
    vi.advanceTimersByTime(300);
    expect(changes).toHaveLength(0); // switching files is not a pending edit

    const edited = Text.of(["one two three"]);
    words.count("b.md", edited);
    words.clear();
    vi.advanceTimersByTime(300);
    expect(changes).toHaveLength(0); // a closed editor's timer does not fire
    expect(words.count("b.md", edited)).toBe(3); // the next look counts right away
  } finally {
    vi.useRealTimers();
  }
});

test("selection size: characters within a line, lines across lines, nothing when empty", () => {
  const doc = Text.of(["abc", "def", "ghi"]);
  expect(selectionSize(doc, 1, 1)).toBe("");
  expect(selectionSize(doc, 0, 1)).toBe("1 char");
  expect(selectionSize(doc, 0, 3)).toBe("3 chars");
  expect(selectionSize(doc, 1, 9)).toBe("3 lines");
});

test("WordCounts: cursor moves on the edited document do not push the recount back", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const words = new WordCounts(() => changes.push(1));
    const first = Text.of(["one two"]);
    words.count("a.md", first);
    const edited = first.replace(first.length, first.length, Text.of([" three"]));
    words.count("a.md", edited);
    for (let i = 0; i < 2; i++) {
      vi.advanceTimersByTime(100);
      expect(words.count("a.md", edited)).toBe(2);
    }
    expect(changes).toHaveLength(0);
    vi.advanceTimersByTime(100); // 300 ms after the edit, not after the last cursor move
    expect(changes).toHaveLength(1);
    expect(words.count("a.md", edited)).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});

import { Text } from "@codemirror/state";
import { expect, test, vi } from "vitest";
import { SearchCounts } from "../searchcount";

const doc = Text.of(["alpha beta", "beta gamma", "beta"]); // "beta" starts at 6, 11 and 22

const searchCount = (d: Text, q: RegExp, head: number) => new SearchCounts(() => {}).count("f", d, q, head);

test("the match at or before the cursor, out of all", () => {
  expect(searchCount(doc, /beta/, 6)).toBe("1/3");
  expect(searchCount(doc, /beta/, 12)).toBe("2/3");
  expect(searchCount(doc, /beta/, doc.length)).toBe("3/3");
});

test("before the first match counts as the first", () => {
  expect(searchCount(doc, /beta/, 0)).toBe("1/3");
});

test("no match is 0/0", () => {
  expect(searchCount(doc, /zeta/, 0)).toBe("0/0");
});

test("flags other than g are kept, and a global query works too", () => {
  expect(searchCount(doc, /BETA/i, 22)).toBe("3/3");
  expect(searchCount(doc, /beta/g, 22)).toBe("3/3");
});

test("many matches stop at a limit and say so", () => {
  const many = Text.of(["a".repeat(3000)]);
  expect(searchCount(many, /a/, 5)).toBe("6/1000+");
});

test("SearchCounts keeps the last count while the document is edited and recounts after a pause", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const counts = new SearchCounts(() => changes.push(1));
    const query = /beta/;
    expect(counts.count("a.md", doc, query, 6)).toBe("1/3");

    const edited = doc.replace(doc.length, doc.length, Text.of(["\nbeta"]));
    expect(counts.count("a.md", edited, query, 6)).toBe("1/3"); // stale until typing pauses
    vi.advanceTimersByTime(299);
    expect(changes).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(changes).toHaveLength(1);
    expect(counts.count("a.md", edited, query, 6)).toBe("1/4");

    // A cursor move on the same document only looks up the match, no new timer.
    expect(counts.count("a.md", edited, query, edited.length)).toBe("4/4");
    vi.advanceTimersByTime(300);
    expect(changes).toHaveLength(1);

    counts.clear();
  } finally {
    vi.useRealTimers();
  }
});

test("SearchCounts counts at once for another file or another query", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const counts = new SearchCounts(() => changes.push(1));
    expect(counts.count("a.md", doc, /beta/, 6)).toBe("1/3");
    expect(counts.count("b.md", doc, /beta/, doc.length)).toBe("3/3");
    expect(counts.count("b.md", doc, /alpha/, 3)).toBe("1/1");

    const edited = doc.replace(0, 0, Text.of(["beta "]));
    counts.count("b.md", edited, /alpha/, 3);
    counts.clear();
    vi.advanceTimersByTime(300);
    expect(changes).toHaveLength(0);
    expect(counts.count("b.md", edited, /alpha/, 3)).toBe("1/1");
  } finally {
    vi.useRealTimers();
  }
});

test("SearchCounts: cursor moves on the edited document do not push the rescan back", () => {
  vi.useFakeTimers();
  try {
    const changes: number[] = [];
    const counts = new SearchCounts(() => changes.push(1));
    counts.count("a.md", doc, /beta/, 6);
    const edited = doc.replace(doc.length, doc.length, Text.of(["\nbeta"]));
    counts.count("a.md", edited, /beta/, 6);
    for (let i = 0; i < 2; i++) {
      vi.advanceTimersByTime(100);
      counts.count("a.md", edited, /beta/, 6);
    }
    expect(changes).toHaveLength(0);
    vi.advanceTimersByTime(100); // 300 ms after the edit, not after the last cursor move
    expect(changes).toHaveLength(1);
    expect(counts.count("a.md", edited, /beta/, 6)).toBe("1/4");
    counts.clear();
  } finally {
    vi.useRealTimers();
  }
});

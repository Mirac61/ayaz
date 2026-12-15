import { describe, expect, it } from "vitest";
import { remaining, toggle } from "./types";

const todos = [
  { id: 1, title: "a", done: false },
  { id: 2, title: "b", done: true },
];

describe("todos", () => {
  it("toggles one item without mutating", () => {
    const next = toggle(todos, 1);
    expect(next[0].done).toBe(true);
    expect(todos[0].done).toBe(false);
  });

  it("counts open items", () => {
    expect(remaining(todos)).toBe(1);
  });
});

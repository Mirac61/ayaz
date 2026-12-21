import { describe, expect, it } from "vitest";
import { worthShowing } from "../inlay";

describe("worthShowing", () => {
  it("drops one-letter parameter names and keeps the rest", () => {
    expect(worthShowing("u:")).toBe(false);
    expect(worthShowing(" d: ")).toBe(false);
    expect(worthShowing("ctx:")).toBe(true);
    expect(worthShowing("time.Time")).toBe(true);
  });
});

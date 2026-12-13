import { afterEach, expect, test, vi } from "vitest";
import { loadLast, saveLast } from "../launchStore";

afterEach(() => vi.unstubAllGlobals());

test("the last configuration is kept per folder", () => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
  });
  saveLast("/a", "Server");
  saveLast("/b", "Other");
  expect(loadLast("/a")).toBe("Server");
  expect(loadLast("/b")).toBe("Other");
  expect(loadLast("/c")).toBeNull();
});

test("broken storage gives null instead of throwing", () => {
  const boom = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: boom, setItem: boom });
  expect(() => saveLast("/a", "x")).not.toThrow();
  expect(loadLast("/a")).toBeNull();
});

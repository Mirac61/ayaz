import { expect, test, vi } from "vitest";
import { exItems, rememberEx } from "../exList";

test("a bare colon lists only a few lines", () => {
  const labels = exItems(":").map((i) => i.label);
  expect(labels).toContain(":w");
  expect(labels).toContain(":wq");
  expect(labels.length).toBeLessThan(8);
});

test("a typed line comes first and runs as it is", () => {
  expect(exItems(":%s/a/b/g")[0]).toMatchObject({ label: ":%s/a/b/g", hint: "Run" });
});

test("a known line is not listed twice", () => {
  expect(exItems(":w").filter((i) => i.label === ":w")).toHaveLength(1);
});

test("a prefix narrows the list", () => {
  const labels = exItems(":set n").map((i) => i.label);
  expect(labels).toEqual([":set n", ":set number", ":set nonumber", ":set nowrap"]);
});

test("incomplete templates fill the picker input instead of running bare", () => {
  const sub = exItems(":").find((i) => i.label === ":%s/");
  expect(sub?.fill).toBe(":%s/");
  expect(exItems(":b")[0]?.fill).toBe(":b ");
  expect(exItems(":%s/a/b/")[0]?.fill).toBeUndefined();
});

test("a bare colon starts with the lines run last", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  rememberEx("%s/a/b/g");
  rememberEx("w");
  const items = exItems(":");
  expect(items.map((i) => i.label).slice(0, 2)).toEqual([":w", ":%s/a/b/g"]);
  expect(items.filter((i) => i.label === ":w")).toHaveLength(1);
  vi.unstubAllGlobals();
});

import { expect, test } from "vitest";
import { exItems } from "./exList";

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

import { expect, test } from "vitest";
import { stripWindow, tabDirs } from "./stripWindow";

const list = ["a", "b", "c", "d", "e", "f"];

test("up to the limit everything is shown", () => {
  expect(stripWindow([], undefined)).toEqual({ shown: [], hidden: 0 });
  expect(stripWindow(list.slice(0, 4), "d")).toEqual({ shown: ["a", "b", "c", "d"], hidden: 0 });
});

test("beyond the limit the rest is counted, and the current file is always among the shown", () => {
  expect(stripWindow(list, "b")).toEqual({ shown: ["a", "b", "c", "d"], hidden: 2 });
  expect(stripWindow(list, "f")).toEqual({ shown: ["a", "b", "c", "f"], hidden: 2 });
  expect(stripWindow(list, undefined)).toEqual({ shown: ["a", "b", "c", "d"], hidden: 2 });
  expect(stripWindow(list, "e", 1)).toEqual({ shown: ["e"], hidden: 5 });
});

test("files with the same name get their folder, others stay short", () => {
  const names = tabDirs(["a/index.ts", "b/c/index.ts", "layout.ts", "d/zoom.ts"]);
  expect(names).toEqual(
    new Map([
      ["a/index.ts", "a/"],
      ["b/c/index.ts", "c/"],
    ]),
  );
});

import { expect, test } from "vitest";
import { tabDirs } from "../stripWindow";

test("files with the same name get their folder, others stay short", () => {
  const names = tabDirs(["a/index.ts", "b/c/index.ts", "layout.ts", "d/zoom.ts"]);
  expect(names).toEqual(
    new Map([
      ["a/index.ts", "a/"],
      ["b/c/index.ts", "c/"],
    ]),
  );
});

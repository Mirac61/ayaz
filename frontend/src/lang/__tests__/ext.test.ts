import { expect, test } from "vitest";
import { extOf } from "../ext";

test("extOf: the lower-case extension after the last dot", () => {
  expect(extOf("a/b/main.GO")).toBe("go");
  expect(extOf("C:/x/y.tar.gz")).toBe("gz");
  expect(extOf("src/viewers/pdf.ts")).toBe("ts");
});

test("extOf: no extension for files without a dot or with a dot-leading name", () => {
  expect(extOf("Makefile")).toBe("");
  expect(extOf(".gitignore")).toBe("");
  expect(extOf("dir.with.dots/file")).toBe("");
  expect(extOf("")).toBe("");
});

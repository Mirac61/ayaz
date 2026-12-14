import { expect, test } from "vitest";
import { firstMissing } from "../lspMissing";

test("a missing server is announced once per language", () => {
  const told = new Set<string>();
  expect(firstMissing(told, "yaml")).toBe(true);
  expect(firstMissing(told, "yaml")).toBe(false);
  expect(firstMissing(told, "gopls")).toBe(true);
});

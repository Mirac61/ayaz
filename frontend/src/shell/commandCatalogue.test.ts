import { expect, test } from "vitest";
import { fallbackCommands, SHELL_TITLES } from "./commandCatalogue";

test("the static catalogue lists every command once, including the workbench's own", () => {
  const all = fallbackCommands();
  const ids = all.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of Object.keys(SHELL_TITLES)) {
    expect(ids, id).toContain(id);
  }
  expect(all.find((c) => c.id === "file.save")?.title).toBe("Save file (:w)");
  expect(all.every((c) => c.title.length > 0)).toBe(true);
  expect(all.length).toBeGreaterThan(100);
});

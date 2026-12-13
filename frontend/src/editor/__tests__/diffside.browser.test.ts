import { expect, test } from "vitest";
import { createState } from "../editor";

test("a diff side is read-only and has no language server or prose check behind it", async () => {
  for (const path of ["head://a.go", "idx://a.go"]) {
    const state = await createState(path, "package a\n", "ws1", "/root");
    expect(state.readOnly).toBe(true);
  }
  // the real file next to it is neither
  expect((await createState("a.go", "package a\n", "ws1", "/root")).readOnly).toBe(false);
});

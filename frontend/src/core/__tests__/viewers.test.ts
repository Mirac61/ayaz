import { expect, test } from "vitest";
import { previewPath } from "../viewers";

test("a saved preview path loses its scheme so restore does not add a second preview://", () => {
  expect(previewPath("preview://site/index.html")).toBe("site/index.html");
  expect(previewPath("site/index.html")).toBe("site/index.html");
});

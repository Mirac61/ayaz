import { expect, test } from "vitest";
import { SIDEBAR_KEY, SIDEBAR_W, clampSidebar } from "../sidebarWidth";

test("the width stays between 160 and 640 px, in whole pixels", () => {
  expect(clampSidebar(SIDEBAR_W)).toBe(248);
  expect(clampSidebar(10)).toBe(160);
  expect(clampSidebar(2000)).toBe(640);
  expect(clampSidebar(300.6)).toBe(301);
});

test("the stored width is the key both windows read", () => {
  expect(SIDEBAR_KEY).toBe("ayaz.sidebarWidth");
});

test("non-finite widths fall back to the default width", () => {
  expect(clampSidebar(Number.NaN)).toBe(SIDEBAR_W);
  expect(clampSidebar(Number.POSITIVE_INFINITY)).toBe(SIDEBAR_W);
});

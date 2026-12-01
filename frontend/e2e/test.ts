import { test as base } from "@playwright/test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { e2eCache } from "../playwright.config";

// The tests share one server and its swap folder: a test that ends with an unsaved buffer left a swap, and its
// "unsaved changes from last time" picker covered the next tests' pages. Each test starts without swaps.
// pinnedTree: the file tree stays beside the code, as most tests expect it. drawer.spec turns it off.
export const test = base.extend<{ noSwaps: void; pinnedTree: boolean }>({
  pinnedTree: [true, { option: true }],
  context: async ({ context, pinnedTree }, use) => {
    if (pinnedTree) {
      // only when nothing is stored, so a test that hides the tree finds it hidden after a reload
      await context.addInitScript(() => {
        if (localStorage.getItem("ayaz.sidebar") === null) {
          localStorage.setItem("ayaz.sidebar", "on");
        }
      });
    }
    await use(context);
  },
  noSwaps: [
    async ({}, use) => {
      rmSync(join(e2eCache, "swap"), { recursive: true, force: true });
      await use();
    },
    { auto: true },
  ],
});

export { expect, type Locator, type Page } from "@playwright/test";

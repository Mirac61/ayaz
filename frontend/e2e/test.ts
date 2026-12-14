import { test as base } from "@playwright/test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { e2eCache } from "../playwright.config";

// Wails v3 method IDs are 32-bit FNV-1a hashes of "pkg.Service.Method".
function wailsMethodID(method: string): number {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(`github.com/Mirac61/ayaz/app.WorkspaceService.${method}`)) {
    h = Math.imul(h ^ b, 0x01000193) >>> 0;
  }
  return h;
}
const SWAP_WRITE = wailsMethodID("SwapWrite");
const SWAP_REMOVE = wailsMethodID("SwapRemove");
const SWAPS = wailsMethodID("Swaps");

// The tests share one server and its swap folder: while one parallel worker holds a dirty buffer past the 2 s hot-exit
// timer, a swap written after rmSync would open the "unsaved changes from last time" picker in another worker's page
// and steal focus from the tree. Only swap.spec turns real swaps on.
// pinnedTree: the file tree stays beside the code, as most tests expect it. drawer.spec turns it off.
export const test = base.extend<{ noSwaps: void; pinnedTree: boolean; swaps: boolean }>({
  pinnedTree: [true, { option: true }],
  swaps: [false, { option: true }],
  context: async ({ context, pinnedTree, swaps }, use) => {
    if (pinnedTree) {
      // only when nothing is stored, so a test that hides the tree finds it hidden after a reload
      await context.addInitScript(() => {
        if (localStorage.getItem("ayaz.sidebar") === null) {
          localStorage.setItem("ayaz.sidebar", "on");
        }
      });
    }
    if (!swaps) {
      await context.route("**/wails/runtime", async (route) => {
        const req = route.request();
        if (req.headers()["x-wails-chunk-id"]) {
          await route.fallback();
          return;
        }
        const raw = req.postData();
        if (!raw || (!raw.includes(String(SWAPS)) && !raw.includes(String(SWAP_WRITE)) && !raw.includes(String(SWAP_REMOVE)))) {
          await route.fallback();
          return;
        }
        let id: number | undefined;
        try {
          const body = JSON.parse(raw) as { object?: number; method?: number; args?: { methodID?: number } };
          if (body.object === 0 && body.method === 0) {
            id = body.args?.methodID;
          }
        } catch {
          await route.fallback();
          return;
        }
        if (id === SWAPS) {
          await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
        } else if (id === SWAP_WRITE || id === SWAP_REMOVE) {
          await route.fulfill({ status: 200, contentType: "application/json", body: "null" });
        } else {
          await route.fallback();
        }
      });
    }
    await use(context);
  },
  noSwaps: [
    async ({ swaps }, use) => {
      if (swaps) {
        rmSync(join(e2eCache, "swap"), { recursive: true, force: true });
      }
      await use();
    },
    { auto: true },
  ],
});

export { expect, type Locator, type Page } from "@playwright/test";

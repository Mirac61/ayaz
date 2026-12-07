import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";
import { expect, test } from "./test";

// A stored "off": the tree is a drawer. A first run without the key pins it, see pin.spec.
test.use({ pinnedTree: false });
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("ayaz.sidebar", "off"));
});

test("drawer: preview follows the cursor, Escape leaves everything as it was, Enter opens, P pins", async ({ page }) => {
  // own files: other specs change the shared ones meanwhile
  const long = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  writeFileSync(join(e2eWorkspace, "zz-drawer-a.txt"), long);
  writeFileSync(join(e2eWorkspace, "zz-drawer-b.txt"), "the second file\n");
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  const drawer = page.locator(".sidebar.drawer");
  const tabs = page.getByRole("tab");
  const status = page.locator(".statusline");
  await expect(tree).toBeFocused();
  await expect(drawer).toBeVisible();

  await page.keyboard.press("/");
  await page.keyboard.type("zz-drawer-a");
  await tree.getByRole("treeitem", { name: "zz-drawer-a.txt" }).click();
  // one trip
  await expect(tree).toBeHidden();
  await expect(tabs).toHaveText(["zz-drawer-a.txt"]);
  await page.keyboard.type("150G");
  await expect(status).toHaveAttribute("data-position", "150:1");
  const scroller = page.locator(".pane .cm-scroller");
  const at = await scroller.evaluate((el) => el.scrollTop);
  expect(at).toBeGreaterThan(500);

  await page.keyboard.type(" e");
  await expect(tree).toBeFocused();
  await expect(tree.getByRole("treeitem", { name: "zz-drawer-a.txt" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("j");
  const preview = page.locator(".peek-preview");
  await expect(preview).toContainText("the second file");
  await expect(page.locator(".titlebar-peek")).toHaveText("zz-drawer-b.txt");
  // a look, not a visit
  await expect(tabs).toHaveText(["zz-drawer-a.txt"]);

  await page.keyboard.press("Escape");
  await expect(tree).toBeHidden();
  await expect(preview).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(status).toHaveAttribute("data-position", "150:1");
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(at);

  await page.keyboard.type(" e");
  await expect(tree.getByRole("treeitem", { name: "zz-drawer-a.txt" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(tree).toBeHidden();
  await expect(preview).toHaveCount(0);
  await expect(tabs).toHaveText(["zz-drawer-a.txt", "zz-drawer-b.txt"]);

  await page.keyboard.type(" e");
  await expect(tree).toBeFocused();
  await page.keyboard.press("Shift+P");
  await expect(drawer).toHaveCount(0);
  await expect(tree).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-content")).toBeFocused();
  // pinned: it stays
  await expect(tree).toBeVisible();
});

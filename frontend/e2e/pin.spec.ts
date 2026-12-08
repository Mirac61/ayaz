import { expect, test } from "./test";

// The real first run: nothing stored, so the tree is pinned beside the code.
test.describe("first run", () => {
  test.use({ pinnedTree: false });

  test("the sidebar is pinned by default", async ({ page }) => {
    await page.goto("/?renderer=dom");
    await expect(page.locator(".sidebar")).toBeVisible();
    await expect(page.locator(".sidebar.drawer")).toHaveCount(0);
  });

  test("unpinning and pinning say so, closing the drawer stays quiet, and a stored off starts as the drawer", async ({
    page,
  }) => {
    const toggle = process.platform === "darwin" ? "Meta+b" : "Control+b";
    await page.goto("/?renderer=dom");
    await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
    await page.keyboard.press(toggle);
    await expect(page.locator(".notification-toast", { hasText: "Sidebar unpinned" })).toBeVisible();
    await page.reload();
    await expect(page.locator(".sidebar.drawer")).toBeVisible();

    // Closing an already unpinned drawer must not toast "Sidebar unpinned". From the Git tab, with the focus
    // outside the sidebar: pressed inside the drawer, the key pins it instead.
    await page.getByRole("button", { name: "Git", exact: true }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press(toggle);
    await expect(page.locator(".sidebar")).toBeHidden();
    await expect(page.locator(".notification-toast", { hasText: "Sidebar unpinned" })).toHaveCount(0);

    await page.keyboard.press(toggle);
    await expect(page.locator(".notification-toast", { hasText: "Sidebar pinned" })).toBeVisible();
    await expect(page.locator(".sidebar.drawer")).toHaveCount(0);
  });
});

import { expect, test } from "./test";

// The real first run: nothing stored, so the tree is pinned beside the code.
test.describe("first run", () => {
  test.use({ pinnedTree: false });

  test("the sidebar is pinned by default", async ({ page }) => {
    await page.goto("/?renderer=dom");
    await expect(page.locator(".sidebar")).toBeVisible();
    await expect(page.locator(".sidebar.drawer")).toHaveCount(0);
  });

  test("unpinning says so and a stored off starts as the drawer", async ({ page }) => {
    await page.goto("/?renderer=dom");
    await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+b" : "Control+b");
    await expect(page.locator(".notification-toast", { hasText: "Sidebar unpinned" })).toBeVisible();
    await page.reload();
    await expect(page.locator(".sidebar.drawer")).toBeVisible();
  });
});

import { expect, test } from "./test";

// The docs are a dialog with a topic list on the left and the rendered topic on the right.
test("F1 opens the docs, topics switch, Esc closes", async ({ page }) => {
  await page.goto("/?renderer=dom");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused(); // the app is ready for keys
  await page.keyboard.press("F1");
  const docs = page.getByRole("dialog", { name: "Ayaz Docs" });
  await expect(docs).toBeVisible();
  await expect(docs.getByRole("region", { name: "Getting Started & Overview" })).toBeVisible();

  await docs.getByRole("button", { name: /Git Suite & Remote Operations/ }).click();
  await expect(docs.getByRole("region", { name: "Git Suite & Remote Operations" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(docs).toBeHidden();
});

// The start page's ? opens the same dialog.
test("start page ? opens the docs", async ({ page }) => {
  await page.goto("/?new&renderer=dom");
  await expect(page.locator(".welcome")).toBeFocused(); // ready for single keys
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Ayaz Docs" })).toBeVisible();
});

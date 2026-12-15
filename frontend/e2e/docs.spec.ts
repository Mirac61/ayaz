import { expect, test } from "./test";

// The docs are a page over the workbench: categories on the left, the article on the right, Esc goes back.
test("F1 opens the docs, categories open topics, Esc closes", async ({ page }) => {
  await page.goto("/?renderer=dom");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused(); // the app is ready for keys
  await page.keyboard.press("F1");
  const docs = page.getByRole("dialog", { name: "Ayaz Docs" });
  await expect(docs.getByRole("article")).toContainText("A calm code editor for people who keep their hands on the keyboard.");

  await docs.getByRole("button", { name: /Git Suite/ }).click();
  await expect(docs.getByRole("article")).toContainText("Git Remote Suite in Ayaz");

  await page.keyboard.press("Escape");
  await expect(docs).toHaveCount(0);
});

// The start page's ? opens the docs.
test("start page ? opens the docs", async ({ page }) => {
  await page.goto("/?new&renderer=dom");
  await expect(page.locator(".welcome")).toBeFocused(); // ready for single keys
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Ayaz Docs" })).toBeVisible();
});

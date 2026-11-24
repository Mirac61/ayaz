import { expect, test } from "./test";

// F1 opens the docs hub, a modal with a topic list; a topic opens by click and Esc closes the hub.
test("F1 opens the docs hub, topics open, Esc closes", async ({ page }) => {
  await page.goto("/?renderer=dom");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused(); // the app is ready for keys
  await page.keyboard.press("F1");
  const hub = page.getByRole("dialog", { name: "Ayaz Docs" });
  await expect(hub).toBeVisible();
  const article = hub.locator(".docs-markdown");
  await expect(article.getByRole("heading", { level: 1, name: "Ayaz" })).toBeVisible();

  await hub.getByRole("button", { name: /Git Suite/ }).click();
  await expect(article).toContainText("Git Remote Suite");

  await page.keyboard.press("Escape");
  await expect(hub).toBeHidden();
});

// The start page's ? opens the same hub, and no folder lands in Recent.
test("start page ? opens the docs hub", async ({ page }) => {
  await page.goto("/?new&renderer=dom");
  await expect(page.locator(".welcome")).toBeFocused(); // ready for single keys
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Ayaz Docs" })).toBeVisible();
  const recent = await page.evaluate(() => localStorage.getItem("ayaz.folders") ?? "");
  expect(recent).not.toContain("/docs");
});

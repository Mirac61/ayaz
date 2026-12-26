import { expect, test } from "./test";
import { e2eConfig } from "../playwright.config";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Settings is a tab of the window: what was typed there is still there after a look at a file, and after closing the tab.
test("Cmd/Ctrl+, opens Settings as a tab that keeps unsaved edits", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();

  await page.keyboard.press("ControlOrMeta+,");
  const size = page.getByRole("spinbutton", { name: "Font size", exact: true });
  await size.fill("17");

  await page.getByRole("tab", { name: "search.txt" }).click();
  await expect(size).toHaveCount(0);
  await page.getByRole("tab", { name: /^Settings/ }).click();
  await expect(size).toHaveValue("17");

  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("tab", { name: /^Settings/ })).toHaveCount(1);
  await page
    .getByRole("tab", { name: /^Settings/ })
    .getByTitle("Close")
    .click();
  await expect(size).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(size).toHaveValue("17");
  await page.getByRole("button", { name: "Revert" }).click();
  await expect(size).not.toHaveValue("17");
});

// Split, :w and the start page: the three ways around the tab.
test("Settings survives a split and :w saves its JSON page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("tab", { name: "JSON file" }).click();
  const json = page.locator(".settings-editor .cm-content");
  await expect(json).toBeVisible();

  await json.click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("Go// e2e");
  await page.keyboard.press("Escape");
  await expect(page.locator(".settings-path .dirty")).toHaveCount(1);
  await page.keyboard.type(":w");
  await page.keyboard.press("Enter");
  await expect(page.locator(".settings-path .dirty")).toHaveCount(0);
  await expect.poll(() => readFileSync(join(e2eConfig, "settings.json"), "utf8")).toContain("// e2e");

  // the editor took the focus: split from the categories
  await page.getByRole("tab", { name: "JSON file" }).click();
  await page.keyboard.press("Control+w");
  await page.keyboard.press("v");
  await expect(json).toHaveCount(1);
  await expect(json).toBeVisible();

  writeFileSync(join(e2eConfig, "settings.json"), '{"onboarded": true}');
});

test("Settings from the start page opens as a tab in an empty editor", async ({ page }) => {
  await page.goto("/?new");
  await expect(page.locator(".welcome")).toBeVisible();
  await page.keyboard.press(",");
  await expect(page.getByRole("tab", { name: /^Settings/ })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toBeVisible();
});

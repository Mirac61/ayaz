import { expect, test } from "./test";

// M2 done-when: open a file and split it by keyboard only, and the palette runs commands.
test("find a file, split, close the split, palette", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();

  await page.keyboard.type(" ff"); // leader works in the tree too
  const picker = page.getByRole("dialog", { name: "Files" });
  await expect(picker).toBeVisible();
  await page.keyboard.type("maingo");
  await expect(picker.getByRole("option", { selected: true })).toHaveText(/src\/main\.go/);
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator(".titlebar .tab.active")).toHaveAttribute("title", "src/main.go");
  await expect(page.locator(".pane .cm-content")).toContainText("package main");

  await page.keyboard.press("Control+w");
  await page.keyboard.press("v");
  await expect(page.locator(".pane")).toHaveCount(2);
  await expect(page.locator(".pane.edge-left .cm-content")).toContainText("package main");
  await expect(page.locator(".pane.edge-left .cm-content")).toBeFocused();

  // an edit shows up in both panes
  await page.keyboard.type("Ohello");
  await page.keyboard.press("Escape");
  await expect(page.locator(".pane .cm-content").first()).toContainText("hello");

  await page.keyboard.press("Control+h");
  await expect(page.locator(".pane").first().locator(".cm-content")).toBeFocused();
  await page.keyboard.type(":q");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pane")).toHaveCount(1);

  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+P" : "Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Commands" });
  await page.keyboard.type("split down");
  await expect(palette.getByRole("option", { selected: true })).toHaveText(/Split pane down/);
  await page.keyboard.press("Enter");
  await expect(page.locator(".pane.edge-top")).toHaveCount(1);
});

test("⌘K works like Space, in insert mode and in a terminal", async ({ page }) => {
  const mod = process.platform === "darwin" ? "Meta" : "Alt";
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  await expect(page.locator(".cm-content")).toContainText("alpha");
  const before = await page.locator(".cm-content").innerText();
  const palette = page.getByRole("dialog", { name: "Commands" });

  await page.keyboard.type("i");
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("fk");
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await page.locator(".cm-content").innerText()).toBe(before);

  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("tc");
  await expect(page.locator("[data-term][data-mode='terminal']")).toBeVisible();
  // the terminal keeps Alt+K for the shell on Linux
  if (mod === "Meta") {
    await page.locator("[data-term] textarea").focus();
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("fk");
    await expect(palette).toBeVisible();
  }
});

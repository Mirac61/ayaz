import { expect, test } from "./test";

// Vim basics that need the workbench: buffers, the alternate file, :set, and the window commands.
test("buffer, option and window commands", async ({ page }) => {
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  const active = page.locator(".titlebar .tab.active, .pane .tab.active");
  const gutter = page.locator(".cm-lineNumbers .cm-gutterElement:visible");
  const ex = async (line: string) => {
    await page.keyboard.type(`:${line}`);
    await page.keyboard.press("Enter");
    // Enter can beat the list's answer; keys typed before the line closes would still land in it
    await expect(page.getByRole("dialog", { name: "Commands" })).toHaveCount(0);
  };
  await tree.getByRole("treeitem", { name: "hello.go" }).click();
  await expect(page.locator(".cm-content")).toContainText("package main");
  await tree.getByRole("treeitem", { name: "go.mod" }).click();
  await expect(active).toContainText("go.mod");

  await page.keyboard.press("Control+6");
  await expect(active).toContainText("hello.go");
  await ex("b go.mod");
  await expect(active).toContainText("go.mod");

  // hybrid by default: line 2 counts from the cursor, with :set nornu it is its own number
  await page.keyboard.type("ggjj");
  await expect(gutter.first()).toHaveText("2");
  await ex("set nornu");
  await expect(gutter.first()).toHaveText("1");
  await ex("set nonu");
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(0);
  await ex("set nu");
  await ex("set rnu");
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(1);

  await ex("vsplit");
  await ex("vsplit");
  await expect(page.locator(".cm-content")).toHaveCount(3);
  await page.keyboard.press("Control+w");
  await page.keyboard.press("w");
  await page.keyboard.press("Control+w");
  await page.keyboard.press("o");
  await expect(page.locator(".cm-content")).toHaveCount(1);
});

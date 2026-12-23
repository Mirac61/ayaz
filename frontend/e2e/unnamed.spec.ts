import { expect, test, type Page } from "./test";

// Text in a [No Name] pane is nowhere else (no buffer, no swap, `:w` has no name for it): nothing may drop it unasked.
const ex = async (page: Page, cmd: string) => {
  await page.keyboard.type(cmd);
  await page.keyboard.press("Enter");
};
const scratch = async (page: Page) => {
  await page.goto("/?renderer=dom");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
  await page.keyboard.press("Control+l");
  await page.keyboard.type("iscratch");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-content")).toContainText("scratch");
};
const kept = (page: Page) => expect(page.locator(".cm-content").filter({ hasText: "scratch" })).toBeVisible();
const error = (page: Page) => expect(page.locator(".notification-toast.toast-error", { hasText: "[No Name]" })).toBeVisible();
const shown = (page: Page) => page.locator(".panes .pane:visible");

test("<Space>tt opens the terminal beside the text", async ({ page }) => {
  await scratch(page);
  await page.keyboard.type(" tt");
  await expect(page.locator(".panes .xterm-rows")).toBeVisible();
  await kept(page);
});

test("<Space>to moves the panel terminal beside the text", async ({ page }) => {
  await scratch(page);
  await page.keyboard.type(" t");
  await expect(page.locator(".panel .xterm-rows")).toBeVisible();
  await page.keyboard.press("Control+Backslash");
  await page.keyboard.press("Control+n");
  await page.keyboard.type(" to");
  await expect(page.locator(".panes .xterm-rows")).toBeVisible();
  await kept(page);
});

test(":e file keeps the text, :e! file discards it", async ({ page }) => {
  await scratch(page);
  await ex(page, ":e README.md");
  await error(page);
  await kept(page);
  await ex(page, ":e! README.md");
  await expect(page.locator(".cm-content")).not.toContainText("scratch");
  await expect(page.locator(".titlebar .tab.active")).toContainText("README.md");
});

test("a click in the file tree keeps the text", async ({ page }) => {
  await scratch(page);
  await page.getByRole("treeitem", { name: "hello.go" }).click();
  await error(page);
  await kept(page);
});

test("Enter in the file picker keeps the text", async ({ page }) => {
  await scratch(page);
  await page.keyboard.type(" ff");
  await expect(page.locator(".picker [role=option]").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await error(page);
  await kept(page);
});

test("an empty [No Name] pane still takes a file", async ({ page }) => {
  await scratch(page);
  await page.keyboard.type("ggdG");
  await ex(page, ":e README.md");
  await expect(page.locator(".titlebar .tab.active")).toContainText("README.md");
  await expect(shown(page)).toHaveCount(1);
});

test(":q in a split asks first, :q! discards", async ({ page }) => {
  await scratch(page);
  await ex(page, ":vsplit");
  await expect(shown(page)).toHaveCount(2);
  await ex(page, ":q"); // the split keeps the focus on the pane with the text
  await error(page);
  await expect(shown(page)).toHaveCount(2);
  await kept(page);
  await ex(page, ":q!");
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("scratch");
});

test(":only keeps the pane with the text", async ({ page }) => {
  await scratch(page);
  await ex(page, ":vsplit");
  await expect(shown(page)).toHaveCount(2);
  await page.keyboard.press("Control+l"); // :only in the other, empty pane
  await ex(page, ":only");
  await error(page);
  await kept(page);
  await ex(page, ":only!");
  await expect(shown(page)).toHaveCount(1);
});

// Closing the window: the server build has no native window, so the toast is what shows that it stayed.
for (const cmd of [":q", ":qa", ":wqa"]) {
  test(`${cmd} on the last pane asks first`, async ({ page }) => {
    await scratch(page);
    await ex(page, cmd);
    await error(page);
    await kept(page);
  });
}

test("a terminal tab dragged onto the text lands beside it", async ({ page }) => {
  await scratch(page);
  await page.keyboard.type(" t");
  await expect(page.locator(".panel .xterm-rows")).toBeVisible();
  const tab = page.locator(".panel .tab").first();
  await tab.dragTo(page.locator(".panes .pane .cm-editor"));
  await expect(page.locator(".panes .xterm-rows")).toBeVisible();
  await kept(page);
});

import { expect, test } from "./test";

// Each workspace keeps its own panes; hidden ones stay alive.
test("workspaces: switch, move, close and reload", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  const shown = page.locator("[data-pane]:visible");
  const spaces = page.getByRole("group", { name: "Workspaces" });
  const tab = page.locator(".titlebar .tabbar.on .tab.active");
  const ex = async (cmd: string) => {
    await page.keyboard.type(cmd);
    await page.keyboard.press("Enter");
  };
  await expect(tree).toBeFocused();
  // text typed into a [No Name] pane is nowhere else: its workspace stays
  const blank = page.locator(".cm-content");
  await page.keyboard.press("Meta+2"); // a switch leaves the focus in the pane
  await page.keyboard.press("Meta+1");
  await ex("iscratch");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+2");
  await expect(spaces.getByRole("button")).toHaveText(["1", "2"]);
  await page.keyboard.press("Meta+1");
  await expect(blank).toContainText("scratch");
  await page.keyboard.type("ggdG");
  await tree.focus();

  // from a blank workspace to another: the blank one goes, the number says where we are
  await page.keyboard.press("Meta+2");
  await expect(spaces.getByRole("button")).toHaveText(["2"]);
  await page.keyboard.press("Meta+1");
  await expect(spaces).toHaveCount(0);
  await tree.getByRole("treeitem", { name: "hello.go" }).click();
  await expect(page.locator(".cm-content")).toContainText("package");
  await ex(":vsplit");
  await expect(shown).toHaveCount(2);
  await page.waitForTimeout(400);
  await ex(":terminal");
  await expect(page.locator(".xterm-rows")).toBeVisible();
  await page.waitForTimeout(500);
  await ex("echo alive-$((40+2))");
  await expect(page.locator(".xterm-rows")).toContainText("alive-42");
  await expect(spaces).toHaveCount(0);

  await page.keyboard.press("Meta+2");
  await expect(shown).toHaveCount(1);
  await expect(spaces.getByRole("button")).toHaveText(["1", "2"]);
  await ex(":e README.md");
  await expect(tab).toContainText("README.md");

  await page.keyboard.press("Meta+1");
  await expect(shown).toHaveCount(3);
  await expect(page.locator(".xterm-rows")).toContainText("alive-42");
  await ex("echo back-$((1+1))"); // the terminal has the focus again
  await expect(page.locator(".xterm-rows")).toContainText("back-2");

  // :q on the last pane of a workspace drops the workspace, not the window
  await page.keyboard.press("Meta+2");
  await expect(tab).toContainText("README.md");
  await ex(":q");
  await expect(shown).toHaveCount(3);
  await expect(spaces).toHaveCount(0);

  // move the terminal away, leave, and let its shell end while hidden
  await page.keyboard.press("Meta+Alt+3");
  await expect(shown).toHaveCount(2);
  await expect(spaces.getByRole("button")).toHaveText(["1", "3"]);
  await page.keyboard.press("Meta+3");
  await expect(page.locator(".xterm-rows")).toContainText("alive-42");
  await ex("sleep 1; exit");
  await page.keyboard.press("Meta+1");
  await expect(spaces).toHaveCount(0, { timeout: 8000 });

  // workspaces survive a reload; the shell of a hidden one must not pull the view over to it
  await page.keyboard.press("Meta+2");
  await ex(":terminal"); // takes over the blank pane
  await expect(shown).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.keyboard.press("Meta+4");
  await ex(":e notes.md");
  await expect(tab).toContainText("notes.md");
  await page.waitForTimeout(800);
  await page.reload();
  await expect(spaces.getByRole("button")).toHaveText(["1", "2", "4"]);
  await expect(spaces.locator("[aria-current]")).toHaveText("4");
  await expect(tab).toContainText("notes.md");
  await page.keyboard.press("Meta+1");
  await expect(tab).toContainText("hello.go");
  await page.keyboard.press("Meta+4");
  await expect(tab).toContainText("notes.md");
});

import { expect, test, type Page } from "./test";

const toggleGlass = async (page: Page) => {
  await page.keyboard.type(" fk"); // <Space>fk: the command palette
  await page.keyboard.type("Toggle transparency");
  await page.keyboard.press("Enter");
};

// AYAZ_SHOTS=1 writes the pictures for a PR description to docs/screenshots/ (not on every run).
const shot = async (page: Page, name: string) => {
  if (process.env.AYAZ_SHOTS) {
    await page.screenshot({ path: `../docs/screenshots/${name}.png` });
  }
};

// Headless there is no window backdrop; a wallpaper-like gradient behind the page shows what see-through looks like.
const wallpaper = (page: Page) =>
  page.addStyleTag({
    content: `.notifications-container { display: none; }
      html::before { content: ""; position: fixed; inset: 0; z-index: -1;
      background: radial-gradient(60% 60% at 20% 20%, #5b7fb5, transparent), radial-gradient(70% 70% at 85% 80%, #b5795b, #2c3e5c); }`,
  });

// Glass: the surfaces are the theme's own colours with alpha, nothing under them adds a second layer.
test("glass surfaces derive from the theme", async ({ page }) => {
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await expect(page.locator(".titlebar .tab.active")).toContainText("README.md");
  await toggleGlass(page);
  await expect(page.locator("html")).toHaveAttribute("data-glass", /.*/);
  for (const sel of ["html", "body", "#root", ".panes", ".sidebar-title"]) {
    // nothing under the surfaces adds a layer: else the glass is nearly opaque; the sidebar header shows the sidebar's colour
    expect(await page.locator(sel).evaluate((el) => getComputedStyle(el).backgroundColor), sel).toBe("rgba(0, 0, 0, 0)");
  }
  // an empty sticky-scroll panel must not stay as a 4 px strip of its own colour under the titlebar
  await expect(page.locator(".cm-sticky")).toBeHidden();
  const css = (sel: string, prop: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
  const side = await css(".sidebar", "background-color");
  expect(side).toMatch(/0\.\d+\)$/); // translucent
  // frostnacht's #0f131a
  expect(side).toMatch(/^color\(srgb 0\.0[56]|^rgba\(15, 19, 26/);
  await wallpaper(page);
  await shot(page, "ui-overhaul-glass");
});

// An empty window: the actions, the key of each, and the project switch (<Space>fp) with the folders you had open.
test("empty window offers the project switch", async ({ page }) => {
  const now = Date.now();
  await page.addInitScript((t) => {
    localStorage.setItem(
      "ayaz.folders",
      JSON.stringify([
        { root: "/work/atlas", name: "atlas", at: t - 2 * 3_600_000 },
        { root: "/work/harbor", name: "harbor", at: t - 26 * 3_600_000 },
        { root: "/work/notes", name: "notes", at: t - 9 * 86_400_000 },
      ]),
    );
  }, now);
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "notes.md" }).click();
  await expect(page.locator(".titlebar .tab.active")).toContainText("notes.md");
  await tree.focus();
  await page.keyboard.type(" bd"); // close the tab: the window is empty again, notes.md is a recent file
  const hub = page.locator(".pane-empty");
  await expect(hub).toContainText("Switch project");
  await expect(hub.locator(".hub-row", { hasText: "Switch project" }).locator("kbd")).toHaveText("fp"); // the Space is drawn as a symbol
  await expect(hub.locator(".hub-project")).toHaveCount(3);
  await expect(hub.locator(".pane-empty-file")).toContainText("notes.md");
  await shot(page, "ui-overhaul-start");
  await toggleGlass(page);
  await expect(page.locator("html")).toHaveAttribute("data-glass", /.*/);
  await wallpaper(page);
  await shot(page, "ui-overhaul-start-glass");
});

// Glass: the tree's context menu blurs what is under it like the picker, else the rows' text reads through its labels.
test("glass: the tree's context menu blurs the rows under it and its labels are heavier", async ({ page }) => {
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await toggleGlass(page);
  await expect(page.locator("html")).toHaveAttribute("data-glass", /.*/);
  await wallpaper(page);
  await tree.getByRole("treeitem", { name: "README.md" }).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter)).toContain(
    "blur",
  );
  expect(
    await menu
      .getByRole("menuitem")
      .first()
      .evaluate((el) => getComputedStyle(el).fontWeight),
  ).toBe("500");
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))); // the shot after the fade-in
  await shot(page, "pr-context-menu-glass");
});

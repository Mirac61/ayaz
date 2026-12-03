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

// The top band holds the project cell and the active pane's tabs, like the mockup; the sidebar header sits below it.
// Every icon in the header sits in the middle of its box.
test("title bar holds project and tabs, the sidebar header sits below", async ({ page }) => {
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await expect(page.locator(".titlebar")).toContainText("README.md");
  await expect(page.locator(".titlebar .tabbar")).toBeVisible();

  const top = (await page.locator(".titlebar").boundingBox())!;
  const strip = (await page.locator(".titlebar .tabbar").boundingBox())!;
  const head = (await page.locator(".sidebar-title").boundingBox())!;
  expect(strip.y).toBeCloseTo(top.y, 1);
  expect(strip.height).toBeCloseTo(top.height, 1);
  expect(head.y).toBeCloseTo(top.y + top.height, 1);
  // The project cell above the tree is exactly as wide as the sidebar, so the band and the panel share one edge;
  // the tabs start where that cell ends.
  const panel = (await page.locator(".sidebar").boundingBox())!;
  const cell = (await page.locator(".titlebar-left").boundingBox())!;
  expect(cell.width).toBeCloseTo(panel.width, 0);
  expect(strip.x).toBeCloseTo(cell.x + cell.width, 0);
  // One unbroken line under the band: the tools cell ends on the band's bottom edge and runs to the window's right
  // edge; a shorter cell floats its hairline above the line the tabs draw.
  const tools = (await page.locator(".titlebar-tools").boundingBox())!;
  expect(tools.y + tools.height, "tools end on the band's bottom").toBeCloseTo(top.y + top.height, 0);
  expect(tools.x + tools.width, "tools reach the window's right edge").toBeCloseTo(page.viewportSize()!.width, 0);

  // Files and Git are words now; the icon controls sit to the right of them.
  for (const btn of await page.locator(".sidebar-title .sidebar-tools button").all()) {
    const b = (await btn.boundingBox())!;
    const i = (await btn.locator("svg").boundingBox())!;
    expect(i.x + i.width / 2, "icon, horizontally").toBeCloseTo(b.x + b.width / 2, 0);
    expect(i.y + i.height / 2, "icon, vertically").toBeCloseTo(b.y + b.height / 2, 0);
    expect(b.y + b.height / 2, "box in the header").toBeCloseTo(head.y + (head.height - 1) / 2, 0);
  }
  await shot(page, "ui-overhaul-normal");
});

// The mockup's Band header: words instead of boxes, an ice underline under the active tab, two tools on the right,
// and + moved into the More menu with the other actions that used to sit around it.
test("title bar follows the Band mockup: text tabs, two tools, plus in More", async ({ page }) => {
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  const tabs = page.locator(".titlebar .tab");
  await expect(tabs).toHaveCount(1);
  await expect(page.locator(".titlebar-tools button")).toHaveCount(2);
  for (const tool of await page.locator(".titlebar-tools .ui-icon").all()) {
    const box = (await tool.boundingBox())!;
    expect(box.width).toBe(27);
    expect(box.height).toBe(27);
  }
  expect(await page.locator(".titlebar-tabs .tabbar").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("10px");
  await expect(page.locator(".titlebar .tab-plus")).toBeHidden();
  const active = page.locator(".titlebar .tab.active");
  expect(await active.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  expect(await active.evaluate((el) => getComputedStyle(el, "::after").backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await page.getByRole("button", { name: "More" }).dispatchEvent("mousedown");
  await expect(page.getByRole("menu")).toBeVisible();
  for (const name of ["New file", "New folder", "New terminal", "Terminal panel", "Sidebar", "Settings"]) {
    await expect(page.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.getByRole("menuitem", { name: "New file" }).click();
  await expect(page.getByRole("dialog", { name: /New file in/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More" }).dispatchEvent("mousedown");
  await page.getByRole("menuitem", { name: "New folder" }).click();
  await expect(page.getByRole("dialog", { name: /New folder in/ })).toBeVisible();
  await page.keyboard.press("Escape");
});

// A narrow window keeps the active tab and the tools usable: the project cell gives way, the strip does not vanish.
test("narrow window keeps tabs and tools in the title bar", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 640 });
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await tree.getByRole("treeitem", { name: "notes.md" }).click();
  const strip = page.locator(".titlebar .tabbar");
  await expect(strip).toBeVisible();
  await expect(strip.locator(".tab.active")).toContainText("notes.md");
  const bar = (await strip.boundingBox())!;
  const tools = (await page.locator(".titlebar-tools").boundingBox())!;
  expect(bar.width).toBeGreaterThan(110);
  expect(bar.x + bar.width).toBeLessThanOrEqual(tools.x + 1);
  expect(tools.x + tools.width).toBeLessThanOrEqual(312);
});

// Glass: the surfaces are the theme's own colours with alpha (not a fixed blue), an inactive tab stays see-through.
test("glass surfaces derive from the theme and the header line stays", async ({ page }) => {
  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await expect(page.locator(".titlebar")).toContainText("README.md");
  await expect(page.locator(".titlebar .tabbar")).toBeVisible();
  // A second tab leaves one inactive, whose hairline the glass check reads.
  await tree.getByRole("treeitem", { name: "notes.md" }).click();
  await expect(page.locator(".titlebar .tabbar .tab:not(.active)")).toBeVisible();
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
  expect(side).toMatch(/^color\(srgb 0\.08|^rgba\(22, 22, 23/); // graphite's #161617, not a blue
  const top = (await page.locator(".titlebar").boundingBox())!;
  const strip = (await page.locator(".titlebar .tabbar").boundingBox())!;
  expect(strip.height).toBeCloseTo(top.height, 1);
  // Text tabs have no boxes; the active tab's ice underline is the only marker on the band.
  const underline = await page
    .locator(".titlebar .tabbar .tab.active")
    .evaluate((el) => getComputedStyle(el, "::after").backgroundColor);
  expect(underline).not.toBe("rgba(0, 0, 0, 0)");
  expect(await css(".titlebar .tabbar .tab:not(.active)", "border-bottom-width")).toBe("0px");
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
  await expect(page.locator(".titlebar")).toContainText("notes.md");
  await tree.focus();
  await page.keyboard.type(" bd"); // close the tab: the window is empty again, notes.md is a recent file
  const hub = page.locator(".pane-empty");
  await expect(hub).toContainText("Switch project");
  await expect(hub.locator(".hub-row", { hasText: "Switch project" }).locator("kbd")).toHaveText("<Space>fp");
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

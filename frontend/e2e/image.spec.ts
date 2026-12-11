import { expect, test } from "./test";

// M10 done-when: all five formats open in the viewer, zoom by keyboard, and a text file brings the editor back.
test("image viewer: formats, zoom, back to the editor", async ({ page }) => {
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  const status = page.locator(".statusline");
  for (const f of ["pic.png", "pic.jpg", "anim.gif", "pic.webp", "logo.svg"]) {
    await tree.getByRole("treeitem", { name: f }).click();
    await expect(page.locator(".titlebar .tab.active")).toContainText(f);
    await expect(status).toContainText("100% fit  64×32");
  }
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined(); // SVG scripts don't run

  await page.keyboard.type("++");
  await expect(status).toContainText("156%  64×32");
  await page.keyboard.type("0");
  await expect(status).toContainText("100% fit");

  await tree.getByRole("treeitem", { name: "hello.go" }).click();
  await expect(page.locator(".cm-content")).toContainText("func hello");
  await expect(status).toHaveAttribute("data-position", "1:1");
});

// The buttons zoom, and an edit (rotate, then save) writes a PNG copy next to the file.
test("image viewer: buttons zoom and an edit saves a copy", async ({ page }) => {
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  const status = page.locator(".statusline");
  await tree.getByRole("treeitem", { name: "pic.png" }).click();
  await expect(status).toContainText("100% fit  64×32");

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(status).toContainText("125%  64×32");
  await page.getByRole("button", { name: "Actual size" }).click();
  await expect(status).toContainText("100%  64×32");
  await page.getByRole("button", { name: "Fit the picture" }).click();
  await expect(status).toContainText("100% fit");

  await page.getByRole("button", { name: "Rotate, flip and crop" }).click();
  await expect(status).toContainText("64×32  edit");
  await page.getByRole("button", { name: "Rotate right" }).click();
  await expect(status).toContainText("32×64  edit");
  await page.getByRole("button", { name: "Save a PNG copy next to the file" }).click();
  await expect(tree.getByRole("treeitem", { name: "pic-edited.png" })).toBeVisible();
});

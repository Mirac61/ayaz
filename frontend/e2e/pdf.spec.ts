import { expect, test } from "./test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";

const measure = (page: import("@playwright/test").Page, name: string) =>
  page.evaluate((n) => performance.getEntriesByName(n).at(-1)?.duration ?? null, name);

// M11 done-when: a 200-page PDF opens within budget and is searched and paged by keyboard (K6, K7 logged).
test("pdf: open, page, search", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "big.pdf" }).click();
  const status = page.locator(".statusline");
  await expect(status).toContainText("page 1/200");
  await expect.poll(() => measure(page, "pdf:first-page")).not.toBeNull();
  console.log(`K6 first page: ${Math.round((await measure(page, "pdf:first-page"))!)} ms`);

  await page.keyboard.press("J");
  await expect(status).toContainText("page 2/200");
  await page.keyboard.press("G");
  await expect(status).toContainText("page 200/200");
  await page.keyboard.type("gg");
  await expect(status).toContainText("page 1/200");

  await page.keyboard.press("/");
  await expect(page.getByRole("textbox", { name: "Search in PDF" })).toBeFocused();
  await page.keyboard.type("zanzibar");
  await page.keyboard.press("Enter");
  await expect(status).toContainText("1/1 matches", { timeout: 10_000 });
  await expect(status).toContainText("page 150/200");
  console.log(`K7 search: ${Math.round((await measure(page, "pdf:find"))!)} ms`);

  await page.keyboard.press("/");
  await page.keyboard.type("nothinglikethis");
  await page.keyboard.press("Enter");
  await expect(status).toContainText('no match for "nothinglikethis"', { timeout: 10_000 });
});

// pdf.js' stylesheet has its own .sidebar (round, shadow, 239px wide): it must stay inside the viewer.
test("pdf: its stylesheet leaves the file tree alone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "big.pdf" }).click();
  await expect(page.locator(".statusline")).toContainText("page 1/200");
  const box = await page.evaluate(() => {
    const side = document.querySelector(".sidebar")!;
    return {
      right: side.getBoundingClientRect().right,
      panes: document.querySelector(".panes")!.getBoundingClientRect().left,
      radius: getComputedStyle(side).borderTopRightRadius,
    };
  });
  expect(box.right).toBe(box.panes);
  expect(box.radius).toBe("0px");
});

// A PDF changed on disk reloads in place, on the same page and zoom.
test("pdf: reload on change keeps page and zoom", async ({ page }) => {
  const file = join(e2eWorkspace, "reload.pdf");
  const pdf = readFileSync(join(e2eWorkspace, "big.pdf"), "latin1");
  writeFileSync(file, pdf, "latin1");
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "reload.pdf" }).click();
  const where = page.locator(".statusline .info");
  await expect(where).toContainText("page 1/200");
  await page.keyboard.press("/");
  await page.keyboard.type("zanzibar");
  await page.keyboard.press("Enter");
  await expect(where).toContainText("page 150/200", { timeout: 10_000 });
  const zoom = async () => (await where.textContent())?.match(/\d+%/)?.[0];
  const before = await zoom();
  await page.keyboard.press("+");
  await expect.poll(zoom).not.toBe(before);
  const zoomed = await zoom();

  writeFileSync(file, pdf.replace("zanzibar", "zebrafly"), "latin1"); // same length, so the xref offsets stay valid
  await expect(page.locator(".pdf-viewer")).toContainText("zebrafly");
  await expect(where).toContainText("page 150/200");
  expect(await zoom()).toBe(zoomed);
});

// Page canvases are drawn by the render worker (S8), and closing the PDF stops it.
test("pdf: pages come from the render worker", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "big.pdf" }).click();
  const status = page.locator(".statusline");
  await expect(status).toContainText("page 1/200");
  await page.keyboard.press("G");
  await expect(status).toContainText("page 200/200");
  await page.keyboard.type("gg");
  await expect(status).toContainText("page 1/200");
  const renders = () => page.evaluate(() => performance.getEntriesByName("pdf:worker-render").length);
  await expect.poll(renders).toBeGreaterThan(0);
  const dark = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('.page[data-page-number="1"] canvas');
      if (!c?.width) {
        return 0;
      }
      const px = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] < 100) {
          n++;
        }
      }
      return n;
    });
  await expect.poll(dark).toBeGreaterThan(1000);

  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("J");
  }
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+P" : "Control+Shift+P");
  await page.keyboard.type("close tab");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pdf-viewer")).toHaveCount(0);
  const after = await renders();
  await page.waitForTimeout(500);
  expect(await renders()).toBe(after);
  expect(errors).toEqual([]);
});

// Like Chrome and Preview: while scrolling, the sharp detail canvas waits (pages show their low-resolution canvas) and
// follows once the scroll stops; redrawing it every other frame cost 120 fps (perf-log).
test.describe("retina", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1600, height: 1000 } });
  test("pdf: the sharp detail canvas follows when scrolling stops", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "big.pdf" }).click();
    await expect(page.locator(".statusline")).toContainText("page 1/200");
    const renders = () => page.evaluate(() => performance.getEntriesByName("pdf:worker-render").length);
    // Waits until no render has landed for 500 ms, returns the count.
    const settle = async () => {
      for (let last = -1; ; await page.waitForTimeout(500)) {
        const n = await renders();
        if (n > 0 && n === last) {
          return n;
        }
        last = n;
      }
    };
    await settle();
    await expect(page.locator('.page[data-page-number="1"] canvas')).toHaveCount(2); // page + detail
    await page.locator(".pdf-viewer").evaluate((box) => (box.scrollTop = 1)); // scrolling down pre-renders the next page
    const settled = await settle();

    // 15 px per frame for 30 frames stays inside page 1, so only the detail canvas would redraw.
    const during = await page.evaluate(async () => {
      const box = document.querySelector<HTMLElement>(".pdf-viewer")!;
      const count = () => performance.getEntriesByName("pdf:worker-render").length,
        n0 = count();
      for (let i = 0; i < 30; i++) {
        await new Promise((f) => requestAnimationFrame(() => f((box.scrollTop += 15))));
      }
      return count() - n0;
    });
    expect(during).toBe(0);
    await expect.poll(renders).toBeGreaterThan(settled);
  });
});

// The buttons in the top right zoom, and Ctrl with the wheel zooms too (a trackpad pinch arrives that way).
test("pdf: the buttons and Ctrl+wheel zoom", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "big.pdf" }).click();
  const status = page.locator(".statusline");
  await expect(status).toContainText("page 1/200");
  const zoom = async () => (await status.textContent())?.match(/\d+%/)?.[0];
  const before = await zoom();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(zoom).not.toBe(before);
  const after = await zoom();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(zoom).toBe(before);
  // A plain wheel only scrolls: the zoom stays.
  const viewer = page.locator(".pdf-viewer");
  const scrollTop = () => viewer.evaluate((el) => el.scrollTop);
  const top = await scrollTop();
  await viewer.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(scrollTop).toBeGreaterThan(top);
  expect(await zoom()).toBe(before);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(zoom).toBe(after);
  // The page is taller than the pane at the zoomed-in scale and fits it whole afterwards.
  // The larger of the two overflows, so a page too wide for the pane counts as well.
  const overflow = () =>
    viewer.evaluate((el) => {
      const page = el.querySelector(".page")!.getBoundingClientRect();
      return Math.max(page.height - el.clientHeight, page.width - el.clientWidth);
    });
  expect(await overflow()).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Fit the page" }).click();
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  await expect(status).toContainText("page 1/200");
});

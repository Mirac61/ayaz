import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";
import { expect, test } from "./test";

test.use({ viewport: { width: 700, height: 420 } });

// Many tabs scroll sideways: a touchpad sends sideways, up/down or slanted steps, a mouse wheel only up/down.
test("the tab row scrolls with sideways and up/down wheel steps", async ({ page }) => {
  const names = Array.from({ length: 8 }, (_, i) => `zz-tabs-${i}.txt`);
  names.forEach((n) => writeFileSync(join(e2eWorkspace, n), n + "\n"));
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  const tabs = page.locator(".titlebar .tab");
  for (const [i, name] of names.entries()) {
    await tree.getByRole("treeitem", { name, exact: true }).dblclick();
    await expect(tabs).toHaveCount(i + 1);
  }
  const strip = page.locator(".titlebar .tab-strip");
  const left = () => strip.evaluate((el) => Math.round(el.scrollLeft));
  const max = await strip.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(max).toBeGreaterThan(300);
  // the tab just opened is in sight
  await expect.poll(left).toBe(max);

  // from the start, `steps` equal wheel events over the row move it by `to` (`slack`: that much may be missing)
  const moves = async (what: string, dx: number, dy: number, steps: number, to: number, slack = 0) => {
    await strip.evaluate((el) => (el.scrollLeft = 100));
    await strip.hover();
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(dx, dy);
    }
    const short = async () => 100 + to - (await left()); // never past the target, at most `slack` before it
    await expect.poll(async () => (await short()) >= 0 && (await short()) <= slack, what).toBe(true);
  };
  await moves("touchpad right", 12, 0, 8, 96);
  await moves("touchpad left", -12, 0, 8, -96);
  await moves("touchpad down", 0, 4, 10, 40);
  await moves("touchpad up", 0, -4, 10, -40);
  await moves("mouse wheel down", 0, 100, 1, 100);
  await moves("mouse wheel up", 0, -100, 1, -100);
  // fingers are never quite straight: the larger direction counts, once
  // the 10 px sideways are WebKit's own scroll, which the added up/down step can overwrite under load
  await moves("slanted, mostly down", 2, 20, 5, 110, 10);
  await moves("slanted, mostly sideways", 20, 2, 5, 100);

  // both ends hold
  await moves("past the start", 0, -2000, 1, -100);
  await moves("past the end", 0, 2000, 1, max - 100);

  // the wheel over the editor leaves the row alone
  await strip.evaluate((el) => (el.scrollLeft = 100));
  await page.locator(".cm-content").hover();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(200);
  expect(await left()).toBe(100);

  // typing redraws the row (the dirty dot): it stays where the user scrolled it
  await page.locator(".cm-content").click();
  await page.keyboard.type("ix");
  await expect(page.locator(".titlebar .tab.active .dirty")).toBeVisible();
  expect(await left()).toBe(100);
});

import { expect, test } from "./test";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";

// Without a content type WebKit sniffs: "<title>…" renders as a page, a bare "<h1>" as plain text.
const page200 = (html: string) => createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(html));

// The Band top bar in the state from the screenshot that triggered the complaint: three tabs, one of them an HTML
// preview. The preview is italic text (no BROWSER capsule), and the right side stays at two tools with no +.
test("band top bar with an HTML preview tab", async ({ page }) => {
  const file = "band-preview.html";
  writeFileSync(join(e2eWorkspace, file), "<title>Band preview</title><h1>preview</h1>");
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await tree.getByRole("treeitem", { name: "hello.go" }).click();
  await tree.getByRole("treeitem", { name: file }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in Browser" }).click();

  await expect(page.locator(".titlebar .tab")).toHaveCount(3);
  const preview = page.locator(".titlebar .tab.preview");
  await expect(preview).toHaveCount(1);
  await expect(preview).toHaveText(file);
  await expect(preview).not.toContainText("BROWSER");
  await expect(page.getByRole("tab", { name: `HTML preview: ${file}` })).toHaveCount(1);
  expect(await preview.evaluate((el) => getComputedStyle(el).fontStyle)).toBe("italic");
  await expect(page.locator(".titlebar .tab.active")).toHaveText(file);
  await expect(page.locator(".titlebar-tools button")).toHaveCount(2);
  await expect(page.locator(".titlebar .tab-plus")).toBeHidden();
  expect(await page.locator(".titlebar .tab.active").evaluate((el) => getComputedStyle(el, "::after").backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  // The tools must still open above a preview page, not just over an editor.
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "New terminal" })).toBeVisible();
  await page.getByRole("menuitem", { name: "New file" }).click();
  await expect(page.getByRole("dialog", { name: /New file in/ })).toBeVisible();
  await page.keyboard.press("Escape");
});

// The browser tab shows a local page, remembers it in the tab, and turns anything but localhost down.
test("browser tab: local page, tab title, no remote addresses", async ({ page }) => {
  const server = page200("<title>t</title><h1>from the dev server</h1>");
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  try {
    await page.goto("/");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "hello.go" }).click();
    await expect(page.locator(".cm-content")).toContainText("func hello");
    // The browser tab doesn't take keyboard focus (keys inside a page never reach the app), so each :browse starts from the editor.
    const browse = async (address: string | number) => {
      await page.getByRole("tab", { name: "hello.go" }).click();
      await page.locator(".cm-content").click();
      await page.keyboard.type(`:browse ${address}`);
      await page.keyboard.press("Enter");
    };
    await browse(port);
    await expect(page.frameLocator("iframe[title=Browser]").locator("h1")).toHaveText("from the dev server");
    await expect(page.locator(".tab.active")).toContainText(`localhost:${port}`);
    await expect(page.locator(".statusline")).toContainText(`http://localhost:${port}/`);

    await browse("example.com");
    await expect(page.getByRole("tab", { name: /^localhost:/ })).toHaveCount(1); // no second browser tab for example.com

    // A server that isn't up yet: the waiting screen, then the page by itself once it answers.
    const late = page200("<h1>now up</h1>");
    await new Promise<void>((done) => late.listen(0, "127.0.0.1", done));
    const lateport = (late.address() as AddressInfo).port;
    await new Promise((done) => late.close(done));
    await browse(lateport);
    await expect(page.locator(".browser-waiting-title")).toContainText(`Nothing is listening on localhost:${lateport}`);
    await new Promise<void>((done) => late.listen(lateport, "127.0.0.1", done));
    await expect(page.frameLocator("iframe[title=Browser]").locator("h1")).toHaveText("now up", { timeout: 8000 });
    late.close();
  } finally {
    server.close();
  }
});

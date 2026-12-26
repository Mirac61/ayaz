import { expect, test } from "./test";
import { e2eWorkspace } from "../playwright.config";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// A remote or container window: the local app asks the page before it closes, the page answers with a raw message.
// Named *-swap: its unsaved text must not be offered back to specs running beside it.
test("a remote window asks before it closes with unsaved text", async ({ page }) => {
  const file = join(e2eWorkspace, "remote-close.txt");
  writeFileSync(file, "one\n");
  await page.addInitScript(() => {
    const w = window as unknown as { sent: string[]; chrome: unknown };
    w.sent = [];
    w.chrome = { webview: { postMessage: (m: string) => w.sent.push(m) } };
  });
  const closes = () =>
    page.evaluate(() => (window as unknown as { sent: string[] }).sent.filter((m) => m === "ayaz:close-window").length);
  const askClose = () => page.evaluate(() => window.dispatchEvent(new Event("ayaz:close-request")));
  await page.goto("/?remote=1&host=vm&folder=/proj");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "remote-close.txt" }).click();
  await expect(page.locator(".cm-content")).toContainText("one");

  await askClose(); // clean: closes at once
  await expect.poll(closes).toBe(1);

  await page.keyboard.type("x");
  await expect(page.locator(".titlebar .dirty")).toBeVisible();
  await askClose();
  const toast = page.locator(".notification-toast", { hasText: 'Unsaved changes in "remote-close.txt"' });
  await expect(toast).toBeVisible();
  expect(await closes()).toBe(1);

  await toast.getByRole("button", { name: "Discard & Close" }).click();
  await expect.poll(closes).toBe(2);
  rmSync(file);
});

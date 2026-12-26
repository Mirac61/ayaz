import { expect, test } from "./test";
import { e2eCache, e2eConfig, e2eWorkspace } from "../playwright.config";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test.describe("hot exit", () => {
  test.use({ swaps: true });

  // :qa no longer refuses unsaved text: it goes to its swap at once (no 2 s wait) and is offered back.
  test("hot exit: :qa keeps typed text without waiting for the timer", async ({ page }) => {
    writeFileSync(join(e2eWorkspace, "swap-q.txt"), "quit\n");
    await page.goto("/");
    const tree = page.getByRole("tree", { name: "Files" });
    await expect(tree).toBeFocused();
    await page.keyboard.press("/");
    await page.keyboard.type("swap-q.txt");
    const editor = page.locator(".cm-content");
    await tree.getByRole("treeitem", { name: "swap-q.txt" }).click();
    await expect(editor).toContainText("quit");
    await page.keyboard.type("Ofast ");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":qa");
    // the window closes once the swap is written; 2829396127 is CloseWindow in the generated bindings
    const closed = page.waitForResponse((r) => (r.request().postData() ?? "").includes("2829396127"));
    await page.keyboard.press("Enter");
    await closed;
    await expect(page.locator(".notification-toast", { hasText: "Unsaved changes" })).toHaveCount(0);

    await page.reload();
    const picker = page.locator(".picker");
    await expect(picker).toContainText('"swap-q.txt" has unsaved changes from last time');
    await page.keyboard.press("Enter");
    // restoring is async: keys typed before the editor has the text and the focus get lost
    await expect(editor).toContainText("fast quit");
    await expect(editor).toBeFocused();
    await page.keyboard.type(":e swap-q.txt");
    await page.keyboard.press("Enter");
    await expect(editor).toContainText("fast quit");
    expect(readFileSync(join(e2eWorkspace, "swap-q.txt"), "utf8")).toBe("quit\n");

    // :w drops the swap again, so the specs after this one see no question
    await page.keyboard.type(":w");
    await page.keyboard.press("Enter");
    // "O" opened a line above; :w trims the trailing space
    await expect.poll(() => readFileSync(join(e2eWorkspace, "swap-q.txt"), "utf8")).toBe("fast\nquit\n");
    await page.waitForTimeout(2500);
    await page.reload();
    await expect(page.getByRole("tree", { name: "Files" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(picker).toHaveCount(0);
  });

  // M49: unsaved text survives a reload (crash, killed app) and is offered back per file.
  test("hot exit: typed text comes back after a reload, or is discarded", async ({ page }) => {
    writeFileSync(join(e2eWorkspace, "swap-a.txt"), "alpha\n");
    writeFileSync(join(e2eWorkspace, "swap-b.txt"), "beta\n");
    await page.goto("/");
    const tree = page.getByRole("tree", { name: "Files" });
    await expect(tree).toBeFocused();
    await page.keyboard.press("/"); // the tree draws only the rows that fit, and this file sorts late: filter first
    await page.keyboard.type("swap-a.txt");
    const editor = page.locator(".cm-content");
    await tree.getByRole("treeitem", { name: "swap-a.txt" }).click();
    await expect(editor).toContainText("alpha");
    await page.keyboard.type("Okept ");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":e swap-b.txt");
    await page.keyboard.press("Enter");
    await expect(editor).toContainText("beta");
    await page.keyboard.type("Odropped ");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(2500); // swaps are written every 2 s

    await page.reload();
    const picker = page.locator(".picker");
    await expect(picker).toContainText("has unsaved changes from last time");
    // One file at a time, in no fixed order: restore swap-a, discard swap-b.
    for (let i = 0; i < 2; i++) {
      const a = (await picker.textContent())!.includes("swap-a.txt");
      if (!a) {
        await page.keyboard.press("ArrowDown");
      } // Discard
      await page.keyboard.press("Enter");
      if (i === 0) {
        await expect(picker).toContainText(a ? "swap-b.txt" : "swap-a.txt");
      }
    }
    await expect(picker).toHaveCount(0);
    // restoring is async: keys typed before the editor has the text and the focus get lost
    await expect(editor).toContainText("kept alpha");
    await expect(editor).toBeFocused();
    await page.keyboard.type(":e swap-a.txt");
    await page.keyboard.press("Enter");
    await expect(editor).toContainText("kept alpha");
    await expect(page.getByTitle("Modified").first()).toBeVisible();
    expect(readFileSync(join(e2eWorkspace, "swap-a.txt"), "utf8")).toBe("alpha\n"); // restored as unsaved, not written

    // :w drops the swap, so the next reload asks nothing.
    await page.keyboard.type(":w");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2500);
    await page.reload();
    await expect(page.getByRole("tree", { name: "Files" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(picker).toHaveCount(0);
  });

  // The swap question waits for the first-start page: both would fight for the keys otherwise.
  test("hot exit: the swap question comes after the first-start page", async ({ page }) => {
    writeFileSync(join(e2eWorkspace, "swap-c.txt"), "gamma\n");
    await page.goto("/");
    await page.keyboard.press("/");
    await page.keyboard.type("swap-c.txt");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "swap-c.txt" }).click();
    await expect(page.locator(".cm-content")).toContainText("gamma");
    await page.keyboard.type("Ounsaved ");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(2500); // swaps are written every 2 s
    const settings = join(e2eConfig, "settings.json");
    try {
      rmSync(settings);
      await page.reload();
      const setup = page.getByRole("dialog", { name: "Welcome to Ayaz" });
      await expect(setup).toBeVisible();
      await expect(page.locator(".picker")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(setup).toHaveCount(0);
      const picker = page.locator(".picker");
      await expect(picker).toContainText("swap-c.txt");
      await expect(picker.locator("input")).toBeFocused();
      // answer it, so no later spec sees the swap
      await page.keyboard.press("ArrowDown"); // Discard
      await page.keyboard.press("Enter");
      await expect(picker).toHaveCount(0);
    } finally {
      writeFileSync(settings, '{"onboarded": true}');
    }
  });

  // A remote or container window: the local app asks the page before it closes, the page answers with a raw message.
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
    // [No Name] has no swap: it has to ask as well
    await page.goto("/?remote=1&host=vm&folder=/proj");
    await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
    await page.keyboard.press("Control+l");
    await page.keyboard.type("iscratch");
    await expect(page.locator(".cm-content")).toContainText("scratch");
    await askClose();
    const unnamed = page.locator(".notification-toast", { hasText: 'Unsaved changes in "[No Name]"' });
    await expect(unnamed).toBeVisible();
    expect(await closes()).toBe(0);
    await unnamed.getByRole("button", { name: "Discard & Close" }).click();
    await expect.poll(closes).toBe(1);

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

  test("hot exit: Discard & Close for [No Name] keeps the other files' swaps", async ({ page }) => {
    writeFileSync(join(e2eWorkspace, "swap-n.txt"), "disk\n");
    await page.goto("/");
    const tree = page.getByRole("tree", { name: "Files" });
    await expect(tree).toBeFocused();
    await page.keyboard.press("Control+l");
    await page.keyboard.type("iscratch");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":vsplit");
    await page.keyboard.press("Enter");
    await expect(page.locator(".panes .pane")).toHaveCount(2);
    await page.keyboard.press("Control+l");
    await page.keyboard.type(":e swap-n.txt");
    await page.keyboard.press("Enter");
    const file = page.locator(".cm-content").filter({ hasText: "disk" });
    await expect(file).toBeVisible();
    await page.keyboard.type("Ounsaved ");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":qa");
    await page.keyboard.press("Enter");
    // the server build has no window to close: the text goes away with the reload
    await page.getByRole("button", { name: "Discard & Close" }).click();
    await page.waitForTimeout(500);

    await page.reload();
    const picker = page.locator(".picker");
    await expect(picker).toContainText('"swap-n.txt" has unsaved changes from last time');
    await page.keyboard.press("ArrowDown"); // discard, so the specs after this one see no question
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(0);
  });
});

test("default fixture ignores a swap written by a parallel worker after test start", async ({ page }) => {
  const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
  const dir = join(e2eCache, "swap", hash(realpathSync(e2eWorkspace)));
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, `${hash("README.md")}.json`), JSON.stringify({ path: "README.md", text: "from parallel worker\n" }));
    await page.goto("/");
    await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(page.locator(".picker")).toHaveCount(0);
  } finally {
    rmSync(join(e2eCache, "swap"), { recursive: true, force: true });
  }
});

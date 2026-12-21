import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";

// M8 done-when: search across the project, walk the quickfix list, replace with preview, all by keyboard.
test("search, quickfix, replace", async ({ page }) => {
  writeFileSync(join(e2eWorkspace, "search.txt"), "alpha beta\nbeta gamma\n");
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
  await page.keyboard.type(" fw");
  const picker = page.getByRole("dialog", { name: /Search in files/ });
  await expect(picker).toBeVisible();
  await page.keyboard.type("beta");
  await expect(picker.getByRole("option")).toHaveCount(2);
  await expect(picker.getByRole("option").first()).toContainText("search.txt:");

  await page.keyboard.press("Control+q");
  await expect(picker).toBeHidden();
  const status = page.locator(".statusline");
  await expect(page.locator(".notification-toast", { hasText: "(1 of 2) alpha beta" })).toBeVisible();
  await page.keyboard.type("]q");
  await expect(page.locator(".notification-toast", { hasText: "(2 of 2) beta gamma" })).toBeVisible();
  await expect(status).toHaveAttribute("data-position", "2:1");
  await page.keyboard.type("]q");
  await expect(page.locator(".notification-toast", { hasText: "No more items" })).toBeVisible();

  await page.keyboard.type(":Replace delta");
  await page.keyboard.press("Enter");
  const preview = page.getByRole("dialog", { name: /Replace 2 matches in 1 files/ });
  await expect(preview.getByRole("option").first()).toContainText("search.txt:1: alpha delta");
  await page.keyboard.press("Enter");
  await expect(page.locator(".notification-toast", { hasText: "Replaced 2 in 1 files" })).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("delta gamma");
  await expect.poll(() => readFileSync(join(e2eWorkspace, "search.txt"), "utf8")).toBe("alpha delta\ndelta gamma\n");

  // After a regex search, $1 and $2 are its groups.
  await page.keyboard.type(" fk");
  await expect(page.getByRole("dialog", { name: "Commands" })).toBeVisible();
  await page.keyboard.type("Toggle regex");
  await expect(page.getByRole("option", { selected: true })).toHaveText(/Toggle regex/);
  await page.keyboard.press("Enter");
  await expect(page.locator(".notification-toast", { hasText: "regex (Go RE2)" })).toBeVisible();
  await page.keyboard.type(" fw");
  await page.keyboard.type("(alpha) (delta)");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Control+q");
  await page.keyboard.type(":Replace $2 $1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /Replace 1 matches/ }).getByRole("option")).toContainText(
    "search.txt:1: delta alpha",
  );
  await page.keyboard.press("Enter");
  await expect.poll(() => readFileSync(join(e2eWorkspace, "search.txt"), "utf8")).toBe("delta alpha\ndelta gamma\n");
});

// In the server build streams must be WebSockets: on the poll transport Go notices a closed tab only after Wails'
// 10-minute grace, and the tab's agent, terminals and language servers run on until then.
test("search streams over a WebSocket, never the poll transport", async ({ page }) => {
  const polls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/wails/stream/poll")) {
      polls.push(r.url());
    }
  });
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
  const socket = page.waitForEvent("websocket", (ws) => ws.url().includes("/wails/stream/ws?name=search"));
  await page.keyboard.type(" fw");
  // once in search.txt, before and after the first test replaces beta
  await page.keyboard.type("alpha");
  await socket;
  await expect(page.getByRole("dialog", { name: /Search in files/ }).getByRole("option")).toHaveCount(1);
  expect(polls).toEqual([]);
});

// The picker already says "No matches" while a search streams: resolves when the search sent with this text has ended.
const searched = (page: Page, sent: string) =>
  new Promise<void>((resolve) =>
    page.on("websocket", (ws) => {
      if (ws.url().includes("name=search")) {
        ws.on("framesent", (f) => String(f.payload).includes(sent) && ws.on("close", () => resolve()));
      }
    }),
  );

// The tree's "Search in folder" searches only that folder; typed -g globs narrow it.
test("search in folder, and -g narrows it", async ({ page }) => {
  // late in the sort order and removed afterwards: other specs expect the tree's first rows of the shared workspace
  mkdirSync(join(e2eWorkspace, "zz-scoped"), { recursive: true });
  writeFileSync(join(e2eWorkspace, "zz-scoped", "in.txt"), "needle here\n");
  writeFileSync(join(e2eWorkspace, "zz-out.txt"), "needle there\n");

  await page.goto("/?renderer=dom");
  const tree = page.getByRole("tree", { name: "Files" });
  await expect(tree).toBeFocused();
  await page.keyboard.press("/"); // the tree draws only the rows that fit: filter first
  await page.keyboard.type("zz-scoped");
  await tree.getByRole("treeitem", { name: "zz-scoped" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Search in folder/ }).click();
  const picker = page.getByRole("dialog", { name: /Search in "zz-scoped\/"/ });
  await expect(picker).toBeVisible();
  await page.keyboard.type("needle");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await expect(picker.getByRole("option").first()).toContainText("zz-scoped/in.txt:");
  const globbed = searched(page, '"*.md"');
  await page.keyboard.type(" -g *.md");
  await globbed;
  await expect(picker.getByText("No matches")).toBeVisible();
  rmSync(join(e2eWorkspace, "zz-scoped"), { recursive: true });
  rmSync(join(e2eWorkspace, "zz-out.txt"));
});

test("-g limits a search to some files, :messages brings back what faded", async ({ page }) => {
  writeFileSync(join(e2eWorkspace, "glob-a.txt"), "quokkaword one\n");
  writeFileSync(join(e2eWorkspace, "glob-b.md"), "quokkaword two\n");
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
  await page.keyboard.type(" fw");
  const picker = page.getByRole("dialog", { name: /Search in files/ });
  await page.keyboard.type("quokkaword");
  await expect(picker.getByRole("option")).toHaveCount(2);
  await page.keyboard.type(" -g *.md");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await expect(picker.getByRole("option").first()).toContainText("glob-b.md:");
  const excluded = searched(page, '"!glob-b*"');
  await page.keyboard.type(" !glob-b*");
  await excluded;
  await expect(picker.getByText("No matches")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.keyboard.type(" fk");
  await page.keyboard.type(":messages");
  await page.keyboard.press("Enter");
  const messages = page.getByRole("dialog", { name: "Messages" });
  await expect(messages).toBeVisible();
});

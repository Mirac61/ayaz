import { expect, test } from "./test";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { e2eConfig } from "../playwright.config";

const hasClangd = (() => {
  try {
    execSync("command -v clangd", { shell: "/bin/sh" });
    return true;
  } catch {
    return false;
  }
})();

// C is served only with its language pack; later specs must see it without again.
const pack = join(e2eConfig, "languages", "cpp");
test.beforeAll(() => {
  mkdirSync(pack, { recursive: true });
  cpSync("../app/testdata/languages/cpp/language.json", join(pack, "language.json"));
});
test.afterAll(() => rmSync(pack, { recursive: true, force: true }));

// M9: clangd through the same lsp stream; no compile_commands.json in the test workspace, so the hint shows.
test("clangd: hint, diagnostic, gd into a system header", async ({ page }) => {
  test.skip(!hasClangd, "clangd not in PATH");
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "hello.c" }).click();
  await expect(page.locator(".notification-toast", { hasText: "no compile_commands.json" })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".cm-lintRange-error")).toBeVisible({ timeout: 30_000 });

  await page.locator(".cm-content").click();
  await page.keyboard.type("gg3j^"); // line 4: printf
  await page.keyboard.type("gd");
  // macOS SDKs declare it in _printf.h
  await expect(page.locator(".titlebar .tab.active")).toHaveAttribute("title", /\/include\/.*printf.*\.h|stdio\.h/, {
    timeout: 30_000,
  });
});

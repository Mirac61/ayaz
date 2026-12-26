import { expect, test } from "./test";
import { e2eConfig, e2eWorkspace } from "../playwright.config";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// settings.json as the tests leave it: the first-start page covers every window until it says "onboarded".
const ONBOARDED = '{"onboarded": true}';

// M34: a saved settings.json or keymap.json applies without a restart; a broken one keeps the last good values.
test("settings.json and keymap.json apply when saved", async ({ page }) => {
  test.setTimeout(20_000);
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  const content = page.locator(".cm-content");
  await expect(content).toBeVisible();
  const tabSize = () => content.evaluate((el) => getComputedStyle(el).tabSize);
  expect(await tabSize()).toBe("4");

  // .txt only, so the tests running next to this one keep their settings.
  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, languages: { txt: { tabWidth: 3 } } }));
  await expect.poll(tabSize).toBe("3");

  writeFileSync(join(e2eConfig, "settings.json"), "{ broken");
  await expect(page.locator(".notification-toast.toast-error", { hasText: "settings.json" })).toBeVisible();
  expect(await tabSize()).toBe("3");

  // A new binding works in Vim right away (the palette from <Space>zp).
  writeFileSync(join(e2eConfig, "keymap.json"), JSON.stringify([{ keys: "<Space>zp", command: "find.commands" }]));
  await expect
    .poll(async () => {
      await content.click();
      await page.keyboard.press("Escape");
      await page.keyboard.type(" zp");
      const open = await page
        .getByRole("dialog")
        .isVisible()
        .catch(() => false);
      if (open) {
        await page.keyboard.press("Escape");
      }
      return open;
    })
    .toBe(true);

  writeFileSync(join(e2eConfig, "settings.json"), ONBOARDED);
  await expect(page.locator(".notification-toast.toast-error")).toHaveCount(0);
  rmSync(join(e2eConfig, "keymap.json"));
});

const hasGopls = (() => {
  try {
    execSync("command -v gopls", { shell: "/bin/sh" });
    return true;
  } catch {
    return false;
  }
})();

// "theme" picks a built-in theme, "themes" holds your own on top of another; both apply when saved. An unknown name only
// loses the theme (the default paints), a broken file is reported and changes nothing.
test("theme and themes in settings.json recolor the chrome, the code and the terminal's page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  const root = page.locator("html");
  const bg = () => root.evaluate((el) => getComputedStyle(el).getPropertyValue("--bg-0").trim());
  const syn = () => root.evaluate((el) => getComputedStyle(el).getPropertyValue("--syn-keyword").trim());
  // frostnacht, the default
  await expect.poll(bg).toBe("#0c0f14");

  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, theme: "tokyo-night" }));
  await expect.poll(bg).toBe("#16161e");
  await expect.poll(syn).toBe("#bb9af7");

  writeFileSync(
    join(e2eConfig, "settings.json"),
    JSON.stringify({ onboarded: true, theme: "mine", themes: { mine: { extends: "gruvbox-dark", ui: { bg0: "#101014" } } } }),
  );
  await expect.poll(bg).toBe("#101014");
  expect(await root.evaluate((el) => getComputedStyle(el).getPropertyValue("--bg-1").trim())).toBe("#282828");

  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, theme: "nope" }));
  await expect.poll(bg).toBe("#0c0f14");
  await expect(page.locator(".notification-toast.toast-error")).toHaveCount(0);

  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, theme: "tokyo-night" }));
  await expect.poll(bg).toBe("#16161e");
  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, theme: 5 }));
  await expect(page.locator(".notification-toast.toast-error", { hasText: '"theme" must be a theme name' })).toBeVisible();
  expect(await bg()).toBe("#16161e"); // the last good theme stays

  writeFileSync(join(e2eConfig, "settings.json"), ONBOARDED);
  await expect.poll(bg).toBe("#0c0f14");
});

const hasGo = (() => {
  try {
    execSync("command -v go", { shell: "/bin/sh" });
    return true;
  } catch {
    return false;
  }
})();

// M43: "inlayHints": true shows gopls' parameter names, saving it off again hides them.
test("inlay hints follow settings.json", async ({ page }) => {
  test.skip(!hasGopls, "gopls not in PATH");
  test.setTimeout(60_000);
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "hello.go" }).click();
  await expect(page.locator(".cm-content")).toContainText("Println");
  const hints = page.locator(".cm-inlay-hint");
  await page.waitForTimeout(500);
  await expect(hints).toHaveCount(0);
  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, inlayHints: true }));
  await expect(hints.first()).toBeVisible({ timeout: 30_000 });
  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, inlayHints: false }));
  await expect(hints).toHaveCount(0);
  writeFileSync(join(e2eConfig, "settings.json"), ONBOARDED);
});

// statusColors recolor the mode in the corner; the old "statusline" setting is read without complaint.
test("the corner's mode takes its colors from statusColors", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
  const mode = page.locator(".statusline .mode");
  await expect(mode).toHaveText("normal", { ignoreCase: true });
  writeFileSync(
    join(e2eConfig, "settings.json"),
    JSON.stringify({ onboarded: true, statusline: "bottom", statusColors: { normal: "#ff0000" } }),
  );
  await expect(mode).toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(page.locator(".notification-toast.toast-error")).toHaveCount(0);
  writeFileSync(join(e2eConfig, "settings.json"), ONBOARDED);
  // back to the default
  await expect(mode).toHaveCSS("color", "rgb(125, 135, 154)");
});

// M52: a task from settings.json runs in a split; its file:line:col lines land in the quickfix list.
test("task: go vet on broken.go fills the quickfix list, <Space>rl runs it again", async ({ page }) => {
  test.skip(!hasGo, "go not in PATH");
  writeFileSync(join(e2eConfig, "settings.json"), JSON.stringify({ onboarded: true, tasks: { vet: "go vet ./broken.go" } }));
  await page.goto("/?renderer=dom");
  const status = page.locator(".statusline");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "README.md" }).click();
  await expect(page.locator(".cm-content")).toContainText(/\S/); // the file's late focus would eat the Enter below
  await page.keyboard.press("Space");
  await page.keyboard.type("rr");
  await expect(page.getByRole("dialog", { name: "Run task" })).toContainText("go vet ./broken.go");
  await page.keyboard.press("Enter");
  // The quickfix list jumps to the first entry; its message may give way to gopls' own on opening broken.go.
  // one tab strip per pane: ".on" is the focused one, the task's terminal has its own active tab
  await expect(page.locator(".titlebar .tabbar.on .tab.active")).toContainText("broken.go", { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-position", "4:2");
  await expect(page.locator("[data-term]")).toContainText("[process exited]"); // the pane stays with the output

  await page.keyboard.press("Space");
  await page.keyboard.type("rl");
  await expect(page.locator("[data-term]")).toHaveCount(2);
  await expect(page.locator("[data-term]").nth(1)).toContainText("undefinedThing", { timeout: 15_000 });
  writeFileSync(join(e2eConfig, "settings.json"), ONBOARDED);
});

// "Hide history" writes the user's settings.json, never one in the opened folder.
test("hiding the git history is saved in the config folder", async ({ page }) => {
  const file = join(e2eConfig, "settings.json");
  writeFileSync(file, ONBOARDED);
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  await page.keyboard.type("gs");
  await page.getByRole("tab", { name: "History" }).click();
  await page.getByRole("button", { name: "History view options" }).click();
  await page.getByRole("menuitem", { name: "Hide history" }).click();
  await expect(page.getByRole("tab", { name: "History" })).toHaveCount(0);
  expect(readFileSync(file, "utf8")).toContain('"gitHistory": false');
  expect(existsSync(join(e2eWorkspace, "settings.json"))).toBe(false);
  writeFileSync(file, ONBOARDED);
  await expect(page.getByRole("tab", { name: "History" })).toBeVisible();
});

// The first start asks which keys to use; the answer goes into settings.json and the page never comes back.
test("first start: VS Code keys, Vim off and a theme end the page", async ({ page }) => {
  test.setTimeout(30_000);
  const file = join(e2eConfig, "settings.json");
  const setup = page.getByRole("dialog", { name: "Welcome to Ayaz" });
  try {
    // answered before: no page
    writeFileSync(file, ONBOARDED);
    await page.goto("/");
    await expect(page.locator(".hub")).toBeVisible();
    await expect(setup).toHaveCount(0);

    // never asked: the page, and Finish writes the answers and onboarded true into the explained file
    rmSync(file, { force: true });
    await page.reload();
    await expect(setup).toBeVisible();
    await setup.getByRole("radio", { name: "Kanagawa" }).click();
    // VS Code turns the Vim switch off on its own
    await setup.getByRole("radio", { name: "VS Code" }).click();
    await expect(setup.getByRole("switch", { name: "Vim mode" })).toHaveAttribute("aria-checked", "false");
    await setup.getByRole("button", { name: /Finish setup/ }).click();
    await expect(setup).toHaveCount(0);
    // the window keeps the picked theme once the page is gone, and after a reload
    const bg = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg-0").trim());
    await expect.poll(bg).not.toBe("#0c0f14");
    const kanagawa = await bg();
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/"vim": false/);
    expect(text).toMatch(/"onboarded": true/);
    expect(text).toMatch(/"keymapPreset": "vscode"/);
    expect(text).toMatch(/"theme": "kanagawa"/);
    expect(text).toContain("// Enable Vim modal editing");

    // it stays gone after a reload, and a file takes typed letters as text
    await page.reload();
    await expect(page.locator(".hub")).toBeVisible();
    await expect(setup).toHaveCount(0);
    await expect.poll(bg).toBe(kanagawa);
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "search.txt" }).click();
    const content = page.locator(".cm-content");
    await expect(content).toBeVisible();
    await content.click();
    // in Vim these keys would be commands, not text
    await page.keyboard.type("zqx");
    await expect(content).toContainText("zqx");

    // Esc puts the page off: Vim stays on, nothing is written
    rmSync(file, { force: true });
    await page.waitForTimeout(800); // the session saves 500 ms after the last change: search.txt must come back
    await page.reload();
    await expect(setup).toBeVisible();
    // the session brings search.txt back after the page is up; Esc before that would leave the focus in the tree
    await expect(content).toContainText(/\S/);
    // the editor's keys do nothing behind the page: no file finder opens next to it
    await page.keyboard.press("ControlOrMeta+p");
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(setup).toHaveCount(0);
    expect(existsSync(file)).toBe(false);
    // the focus is back in the file the session restored, and Vim is still on (Space is the leader key, not a space)
    await expect(content).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.type("ff");
    await expect(page.getByRole("dialog")).toBeVisible();
  } finally {
    writeFileSync(file, ONBOARDED);
  }
});

// keymapPreset "vscode" adds VS Code's chords to the keymap as soon as settings.json is saved.
test("keymapPreset vscode: Ctrl+` opens the terminal panel, the default keymap does not", async ({ page }) => {
  test.setTimeout(30_000);
  const file = join(e2eConfig, "settings.json");
  try {
    writeFileSync(file, JSON.stringify({ onboarded: true }));
    await page.goto("/");
    await expect(page.locator(".hub")).toBeVisible();
    // the keymap is built once a built-in chord works; only then "nothing happens" means something
    await page.keyboard.press("ControlOrMeta+Shift+P");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    const panel = page.locator(".panel");
    const toggle = async () => {
      await page.keyboard.press("Control+Backquote");
      return panel.waitFor({ state: "visible", timeout: 700 }).then(
        () => true,
        () => false,
      );
    };
    expect(await toggle()).toBe(false);

    writeFileSync(file, JSON.stringify({ onboarded: true, keymapPreset: "vscode" }));
    // a press before the new keymap is built does nothing; one after it opens the panel
    await expect.poll(toggle).toBe(true);
  } finally {
    writeFileSync(file, ONBOARDED);
  }
});

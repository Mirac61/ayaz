import { expect, test } from "./test";
import { execFileSync } from "node:child_process";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";

// Commits only this file: other tests run in parallel and change theirs.
const commit = (file: string) => {
  const git = (...a: string[]) =>
    execFileSync("git", ["-C", e2eWorkspace, "-c", "user.name=e2e", "-c", "user.email=e2e@ayaz", ...a]);
  git("add", file);
  git("commit", "-q", "-m", file, "--", file);
};

// M19: signs for changed lines, ]c, reset, the branch, and a commit from outside clears the signs (Go's poll).
test("git gutter, hunk keys, branch and a commit from outside", async ({ page }) => {
  const file = "gitgutter.txt";
  writeFileSync(join(e2eWorkspace, file), "one\ntwo\nthree\nfour\n");
  commit(file);
  await page.goto("/");
  const status = page.locator(".statusline");
  await expect(page.locator(".statusline .branch")).toContainText("main");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("four");

  await page.keyboard.type("jjAX"); // line 3
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-git-mod")).toHaveCount(1);
  await page.keyboard.type("gg]c");
  await expect(status).toHaveAttribute("data-position", "3:1");
  await page.keyboard.type(" hp");
  await expect(page.locator(".cm-git-preview .del")).toContainText("three");
  await page.keyboard.type(" hr");
  await expect(page.locator(".cm-git-mod")).toHaveCount(0);
  await expect(page.locator(".titlebar .dirty:visible")).toHaveCount(0);

  writeFileSync(join(e2eWorkspace, file), "one\ntwo\nthree\nfour\nfive\n"); // the clean buffer reloads
  await expect(page.locator(".cm-git-add")).toHaveCount(1);
  commit(file);
  await expect(page.locator(".cm-git-add")).toHaveCount(0, { timeout: 5000 });
});

// M29: the tree colors new and changed files and follows a commit from outside.
test("git status colors the tree", async ({ page }) => {
  const file = "gittree.txt";
  writeFileSync(join(e2eWorkspace, file), "one\n");
  await page.goto("/");
  const name = page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).locator(".tree-name");
  await expect(name).toHaveClass(/git-add/);
  commit(file);
  await expect(name).not.toHaveClass(/git-/, { timeout: 5000 }); // Go polls the index once a second
  writeFileSync(join(e2eWorkspace, file), "two\n");
  await expect(name).toHaveClass(/git-mod/);
});

// M30: <Space>gd shows the HEAD text of changed lines inline and toggles off.
test("diff against HEAD", async ({ page }) => {
  const file = "gitdiff.txt";
  writeFileSync(join(e2eWorkspace, file), "red\ngreen\nblue\n"); // not search.spec's words: it counts matches
  commit(file);
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("blue");
  await page.keyboard.type("jciwGREEN");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-git-mod")).toHaveCount(1);
  await page.keyboard.type(" gd");
  await expect(page.locator(".cm-deletedChunk")).toContainText("green");
  await page.keyboard.type(" gd");
  await expect(page.locator(".cm-deletedChunk")).toHaveCount(0);
});

// merge caches a deleted block's DOM by its chunk: two views on one state took that node from each other forever.
for (const file of ["gitsplit.txt", "gitsplit.md"]) {
  test(`a second pane opens with the inline diff on: ${file}`, async ({ page }) => {
    writeFileSync(join(e2eWorkspace, file), "red\ngreen\nblue\npink\ngray\n");
    commit(file);
    writeFileSync(join(e2eWorkspace, file), "red\nGREEN\nblue\npink\ngray\n");
    await page.goto("/");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
    await expect(page.locator(".cm-git-mod")).toHaveCount(1);
    await page.keyboard.type(" gd");
    const editors = page.locator(".pane .cm-editor");
    const deleted = page.locator(".cm-deletedChunk");
    await expect(deleted).toHaveCount(1);

    await page.keyboard.type(" gD");
    await expect(editors).toHaveCount(2);
    // the HEAD side
    await expect(editors.first().locator(".cm-content")).toContainText("green");
    // the other side keeps its inline diff
    await expect(deleted).toHaveCount(1);
    await page.keyboard.type(" gD");
    await expect(editors).toHaveCount(1);

    // A plain split shows the inline diff in both panes, also for a hunk made afterwards.
    await page.keyboard.type(":vsplit");
    await page.keyboard.press("Enter");
    await expect(editors).toHaveCount(2);
    await expect(deleted).toHaveCount(2);
    await page.keyboard.type("4GAX");
    await page.keyboard.press("Escape");
    await expect(deleted).toHaveCount(4);
    // nothing of this reaches the disk
    await page.keyboard.type("u");
    await expect(deleted).toHaveCount(2);
  });
}

// M60: <Space>gb shows who changed the line, above it; an edited line is "not committed"; moving clears it.
test("inline blame", async ({ page }) => {
  const file = "gitblame.txt";
  writeFileSync(join(e2eWorkspace, file), "one\ntwo\n");
  commit(file);
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("two");
  await page.locator(".cm-content").click();
  await page.keyboard.type("gg gb");
  await expect(page.locator(".cm-blame")).toContainText("e2e, ");
  await expect(page.locator(".cm-blame")).toContainText(file);
  await page.keyboard.type("j");
  await expect(page.locator(".cm-blame")).toHaveCount(0);
  await page.keyboard.type("AX");
  await page.keyboard.press("Escape");
  await page.keyboard.type(" gb");
  await expect(page.locator(".cm-blame")).toHaveText("Not committed yet");
});

// M61: <Space>hs stages the hunk under the cursor (only that one), the sign turns dim, <Space>hu takes it out again.
test("stage and unstage a hunk", async ({ page }) => {
  const file = "gitstage.txt";
  writeFileSync(join(e2eWorkspace, file), "one\ntwo\nthree\nfour\nfive\n");
  commit(file);
  const cached = () => execFileSync("git", ["-C", e2eWorkspace, "diff", "--cached", "-U0", "--", file]).toString();
  await page.goto("/");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("five");
  await page.locator(".cm-content").click();
  await page.keyboard.type("ggAX"); // line 1
  await page.keyboard.press("Escape");
  await page.keyboard.type("5GAY"); // line 5 ("G" is the empty line after the last newline)
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-git-mod")).toHaveCount(2);

  await page.keyboard.type("gg hs");
  await expect(page.locator(".notification-toast", { hasText: "Hunk staged" })).toBeVisible();
  await expect(page.locator(".cm-git-staged")).toHaveCount(1, { timeout: 5000 });
  expect(cached()).toContain("+oneX");
  expect(cached()).not.toContain("fiveY"); // the other hunk and the unsaved text stay out of it

  await page.keyboard.type(" hu");
  await expect(page.locator(".notification-toast", { hasText: "Hunk unstaged" })).toBeVisible();
  await expect(page.locator(".cm-git-staged")).toHaveCount(0, { timeout: 5000 });
  expect(cached()).toBe("");
  await page.keyboard.type("5G hs"); // the second one, on its own
  await expect(page.locator(".cm-git-staged")).toHaveCount(1, { timeout: 5000 });
  expect(cached()).toContain("+fiveY");
  expect(cached()).not.toContain("oneX");
});

// M62: markers in a file are coloured, ]x jumps to the next conflict, <Space>mt / mo take a side.
test("merge conflict: colours, ]x, take theirs and ours", async ({ page }) => {
  const file = "conflict.txt";
  const block = (n: string) => `<<<<<<< HEAD\nours ${n}\n=======\ntheirs ${n}\n>>>>>>> feature\n`;
  writeFileSync(join(e2eWorkspace, file), `top\n${block("one")}mid\n${block("two")}end\n`);
  await page.goto("/");
  await page.keyboard.press("/");
  await page.keyboard.type(file);
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("theirs two");
  await expect(page.locator(".cm-conflict-marker")).toHaveCount(6);
  await page.locator(".cm-content").click();
  await page.keyboard.type("gg]x");
  await expect(page.locator(".statusline")).toHaveAttribute("data-position", "2:1");
  await page.keyboard.type("]x");
  await expect(page.locator(".statusline")).toHaveAttribute("data-position", "8:1");
  await page.keyboard.type("j mt"); // the second: theirs
  await expect(page.locator(".cm-content")).toContainText("theirs two");
  await expect(page.locator(".cm-content")).not.toContainText("ours two");
  await page.keyboard.type("gg]xj mo"); // the first: ours (the cursor sits inside it)
  await expect(page.locator(".cm-content")).not.toContainText("theirs one");
  await expect(page.locator(".cm-conflict-marker")).toHaveCount(0);
  await page.keyboard.type(":e!"); // nothing of this reaches the disk
  await page.keyboard.press("Enter");
});

// A Markdown file that nobody touched for a while, as "smart" mode sees it: committed, and with `text` on disk since an hour.
const agedMd = (file: string, text?: string) => {
  const path = join(e2eWorkspace, file);
  writeFileSync(path, "# Title\n\nold line\n");
  commit(file);
  if (text !== undefined) {
    writeFileSync(path, text);
  }
  const hourAgo = new Date(Date.now() - 3_600_000);
  utimesSync(path, hourAgo, hourAgo);
};

// The reading view covers the editor, git gutter and diff included.
test("markdown with changes opens in the source, a diff leaves the reading view", async ({ page }) => {
  agedMd("mdclean.md");
  agedMd("mdchanged.md", "# Title\n\nnew line\n");
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Files" });
  const reading = page.locator(".cm-editor.cm-reading");

  await tree.getByRole("treeitem", { name: "mdclean.md" }).click();
  await expect(reading).toHaveCount(1);

  await tree.getByRole("treeitem", { name: "mdchanged.md" }).click();
  await expect(page.locator(".cm-git-mod")).toHaveCount(1); // HEAD has arrived
  await expect(reading).toHaveCount(0);

  await page.keyboard.type(" mr");
  await expect(reading).toHaveCount(1);
  await page.keyboard.type(" gd");
  await expect(reading).toHaveCount(0);
  await expect(page.locator(".cm-deletedChunk")).toContainText("old line");

  // A diff hidden by the reading view is shown again, not turned off.
  await page.keyboard.type(" mr");
  await expect(reading).toHaveCount(1);
  await page.keyboard.type(" gd");
  await expect(reading).toHaveCount(0);
  await expect(page.locator(".cm-deletedChunk")).toContainText("old line");

  // The diff split leaves it too, and its HEAD side opens as source.
  await page.keyboard.type(" mr");
  await expect(reading).toHaveCount(1);
  await page.keyboard.type(" gD");
  await expect(page.locator(".pane .cm-editor")).toHaveCount(2);
  await expect(reading).toHaveCount(0);
});

// The panel opens the file and asks for the diff at once, before HEAD may have arrived.
for (const file of ["panelaged.md", "panelfresh.txt"]) {
  test(`git panel diff of a file that is not open: ${file}`, async ({ page }) => {
    if (file.endsWith(".md")) {
      agedMd(file, "# Title\n\nnew line\n");
    } else {
      writeFileSync(join(e2eWorkspace, file), "old line\n");
      commit(file);
      writeFileSync(join(e2eWorkspace, file), "new line\n");
    }
    await page.goto("/");
    await expect(page.getByRole("tree", { name: "Files" })).toBeVisible();
    await page.getByRole("tree", { name: "Files" }).press("Space");
    await page.keyboard.type("gs");
    await page.locator(".git-change-row", { hasText: file }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Inline diff against HEAD/ }).click();
    await expect(page.locator(".cm-deletedChunk")).toContainText("old line");
    await expect(page.locator(".cm-editor.cm-reading")).toHaveCount(0);
  });
}

// The branch name in the Git panel opens the branch picker, the popup <Space>gb runs: it lists the branches and offers
// a new one for a name no branch has. The remote icons sit on the header, not in a box. Picking is covered in Go:
// switching here would change the branch other tests share.
test("git panel: the branch opens the branch picker, remote icons have no box", async ({ page }) => {
  execFileSync("git", ["-C", e2eWorkspace, "branch", "-f", "e2e/other"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Git", exact: true }).click();
  const panel = page.getByRole("region", { name: "Git changes" });
  await expect(panel.locator(".branch-name")).toHaveText("main");
  const toolbar = panel.locator(".git-remote-toolbar");
  expect(await toolbar.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgba(0, 0, 0, 0)");

  await panel.getByRole("button", { name: "Switch branch" }).click();
  const picker = page.getByRole("dialog", { name: "Switch or create branch" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option", { name: "e2e/other", exact: true })).toBeVisible();

  await page.keyboard.type("e2e/brand-new");
  await expect(picker.getByRole("option", { name: "Create branch e2e/brand-new", exact: true })).toBeVisible();
});

// The branch in the status line switches branches: a click and the shortcut open the same picker.
test("status line: the branch opens the branch picker", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Files" })).toBeFocused();
  await page.locator(".statusline .branch").dispatchEvent("mousedown");
  const picker = page.getByRole("dialog", { name: "Switch or create branch" });
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+g" : "Control+Shift+g");
  await expect(picker).toBeVisible();
});

// Toggling a comparison off must not end a shell that was opened in its pane.
test("a terminal in the comparison pane survives toggling it off", async ({ page }) => {
  const file = "gitterm.txt";
  writeFileSync(join(e2eWorkspace, file), "one\n");
  commit(file);
  writeFileSync(join(e2eWorkspace, file), "two\n");
  await page.goto("/?renderer=dom");
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
  await expect(page.locator(".cm-content")).toContainText("two");
  await page.keyboard.type(":Gdiff");
  await page.keyboard.press("Enter");
  const panes = page.locator(".pane");
  await expect(panes).toHaveCount(2);
  await expect(panes.first().locator(".cm-content")).toContainText("one");
  await panes.first().locator(".cm-content").click();
  await page.keyboard.type(" tt");
  await expect(page.locator(".pane-term")).toHaveCount(1);
  await panes.last().locator(".cm-content").click();
  await page.keyboard.type(":Gdiff");
  await page.keyboard.press("Enter");
  await expect(page.getByText("HEAD", { exact: true })).toHaveCount(0);
  await expect(page.locator(".pane-term")).toHaveCount(1);
  await expect(panes).toHaveCount(2);
});

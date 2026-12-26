import { expect, test, type Page } from "./test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";

const git = (...a: string[]) =>
  execFileSync("git", ["-C", e2eWorkspace, "-c", "user.name=e2e", "-c", "user.email=e2e@ayaz", ...a]);
const commit = (file: string, text: string) => {
  writeFileSync(join(e2eWorkspace, file), text);
  git("add", file);
  git("commit", "-q", "-m", file, "--", file);
};
const ex = async (page: Page, command: string) => {
  await page.keyboard.type(`:${command}`);
  await page.keyboard.press("Enter");
};

// The repository is mid-merge here, so this runs alone: commits of other tests would fail.
test("from the HEAD split to the merge view", async ({ page }) => {
  const file = "merge.txt";
  git("reset", "-q"); // git.spec leaves a hunk staged, and a merge refuses to start over one
  commit(file, "base\n");
  git("checkout", "-q", "-b", "e2e-theirs");
  commit(file, "theirs-line\n");
  git("checkout", "-q", "main");
  commit(file, "ours-line\n");
  expect(() => git("merge", "e2e-theirs")).toThrow();
  try {
    await page.goto("/?renderer=dom");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: file }).click();
    await expect(page.locator(".cm-content")).toContainText("theirs-line");
    await ex(page, "Gdiff");
    const panes = page.locator(".pane");
    await expect(panes).toHaveCount(2);
    await panes.last().locator(".cm-content").click();
    await ex(page, "Gmerge");
    await expect(panes).toHaveCount(3);
    // Ours has the same text as HEAD: only the badge tells them apart
    await expect(page.getByText("OURS", { exact: true })).toHaveCount(1);
    await expect(page.getByText("THEIRS", { exact: true })).toHaveCount(1);
    await expect(page.getByText("HEAD", { exact: true })).toHaveCount(0);
    // toggles the sides off
    await ex(page, "Gmerge");
    await expect(panes).toHaveCount(1);
  } finally {
    git("merge", "--abort");
    git("branch", "-q", "-D", "e2e-theirs");
  }
});

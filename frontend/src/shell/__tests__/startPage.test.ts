import { expect, it } from "vitest";
import { ago, branchText, needsOnboarding, postponeOnboarding, sky } from "../startPage";

it("describes a folder's branch", () => {
  const s = { repo: true, branch: "dev", ahead: 2, behind: 0, changed: ["app/history.go", "README.md", "a/b/c.ts", "d.go"] };
  expect(branchText(s)).toBe("dev, 2 commits ahead");
  expect(branchText({ ...s, ahead: 0 })).toBe("dev, up to date");
  expect(branchText({ ...s, ahead: 1, behind: 3 })).toBe("dev, 1 commit ahead, 3 commits behind");
  expect(branchText({ ...s, repo: false })).toBe("No git repository");
});

it("says when a folder was opened", () => {
  const now = Date.UTC(2026, 10, 15, 12);
  const h = 3_600_000;
  expect(ago(undefined, now)).toBe("");
  expect(ago(now - 2 * h, now)).toBe("2 hours ago");
  expect(ago(now - 30 * h, now)).toBe("yesterday");
  expect(ago(now - 4 * 24 * h, now)).toBe("4 days ago");
  expect(ago(now - 9 * 24 * h, now)).toBe("last week");
  expect(ago(now - 20 * 24 * h, now)).toBe("2 weeks ago");
});

it("draws the same sky every time", () => {
  expect(sky()).toEqual(sky());
  expect(sky(10)).toHaveLength(10);
});

it("asks for the keys until settings.json says it was answered", () => {
  expect(needsOnboarding({})).toBe(true);
  expect(needsOnboarding({ onboarded: false })).toBe(true);
  expect(needsOnboarding({ onboarded: true })).toBe(false);
});

it("puts the question off until the app restarts, whichever project is open", () => {
  postponeOnboarding();
  expect(needsOnboarding({})).toBe(false);
  postponeOnboarding(false);
  expect(needsOnboarding({})).toBe(true);
});

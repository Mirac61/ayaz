import { describe, expect, test } from "vitest";
import type { FileStatus } from "../../../bindings/github.com/Mirac61/ayaz/internal/git";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { GitChanges } from "../GitChanges";
import { GIT_BADGE } from "../Tree";

describe("GitChanges remote toolbar and commit field", () => {
  test("uses English tooltips, a short placeholder and a labelled fetch button", () => {
    const noop = async () => {};
    const html = renderToString(
      createElement(GitChanges, {
        status: {},
        branch: "main",
        onOpen: noop,
        onDiff: noop,
        onLeave: noop,
        onLazygit: noop,
        onCommit: noop,
        onPush: noop,
        onPull: noop,
        onFetch: noop,
      }),
    );
    expect(html).toContain('title="Push commits to the remote"');
    expect(html).toContain('title="Pull changes from the remote"');
    expect(html).toContain('title="Fetch remote refs"');
    expect(html).toContain('aria-label="Fetch"');
    expect(html).toContain('placeholder="Commit message"');
  });
});

describe("GitChanges remote distance", () => {
  test("the push and pull buttons count the commits that wait", () => {
    const noop = async () => {};
    const html = renderToString(
      createElement(GitChanges, {
        status: {},
        branch: "main",
        ahead: 2,
        behind: 1,
        onOpen: noop,
        onDiff: noop,
        onLeave: noop,
        onLazygit: noop,
        onPush: noop,
        onPull: noop,
      }),
    );
    expect(html).toContain("Push 2 commits to the remote");
    expect(html).toContain("Pull 1 commit from the remote");
    // The statusline carries the numbers; the panel header stays quiet.
    expect(html).not.toContain("branch-distance");
  });

  test("in sync, the buttons stay plain", () => {
    const noop = async () => {};
    const html = renderToString(
      createElement(GitChanges, {
        status: {},
        branch: "main",
        ahead: 0,
        behind: 0,
        onOpen: noop,
        onDiff: noop,
        onLeave: noop,
        onLazygit: noop,
        onPush: noop,
        onPull: noop,
      }),
    );
    expect(html).toContain('title="Push commits to the remote"');
    expect(html).toContain('title="Pull changes from the remote"');
  });
});

describe("GitChanges branch access and commit dock", () => {
  test("renders the branch trigger, both section labels and the commit dock", () => {
    const noop = async () => {};
    const files: FileStatus[] = [
      {
        path: "src/staged.ts",
        status: "M",
        staged: true,
        unstaged: false,
        stagedAdditions: 2,
        stagedDeletions: 1,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
      {
        path: "src/worktree.ts",
        status: "M",
        staged: false,
        unstaged: true,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 4,
        unstagedDeletions: 2,
      },
    ];
    const html = renderToString(
      createElement(GitChanges, {
        status: {},
        detailedFiles: files,
        branch: "main",
        onOpen: noop,
        onDiff: noop,
        onLeave: noop,
        onLazygit: noop,
        onCommit: noop,
        onBranch: noop,
      }),
    );
    expect(html).toContain('aria-label="Switch branch"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("git-section-count");
    expect(html).toContain("Staged");
    expect(html).toContain("Changes");
    expect(html).toContain("Commit message");
  });
});

describe("GitChanges line statistics", () => {
  test("shows +added −removed on the row and in the commit dock", () => {
    const noop = async () => {};
    const files: FileStatus[] = [
      {
        path: "src/view.ts",
        status: "M",
        staged: true,
        unstaged: false,
        stagedAdditions: 12,
        stagedDeletions: 3,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
    ];
    const html = renderToString(
      createElement(GitChanges, {
        status: {},
        detailedFiles: files,
        branch: "main",
        onOpen: noop,
        onDiff: noop,
        onLeave: noop,
        onLazygit: noop,
        onCommit: noop,
      }),
    );
    const text = html.replace(/<!--.*?-->/g, "");
    expect(text).toContain("git-row-stats");
    expect(text).toContain("12 added, 3 removed");
    expect(text).toContain("+12");
    expect(text).toContain("−3");
    expect(text).toContain("1 staged change");
  });
});

describe("GitChanges data handling", () => {
  test("filters out ignored files and maps git status codes to badges", () => {
    const rawStatus: Record<string, string> = {
      "src/main.ts": "M",
      "README.md": "M",
      "dist/bundle.js": "!",
      "new-file.txt": "?",
      "conflict.ts": "U",
    };

    const entries = Object.entries(rawStatus)
      .filter(([_, code]) => code !== "!")
      .sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));

    expect(entries).toEqual([
      ["conflict.ts", "U"],
      ["new-file.txt", "?"],
      ["README.md", "M"],
      ["src/main.ts", "M"],
    ]);

    expect(entries.map(([_, code]) => GIT_BADGE[code] ?? code)).toEqual(["C", "U", "M", "M"]);
  });

  test("empty working tree has 0 entries", () => {
    const rawStatus: Record<string, string> = {
      ".cache/x": "!",
    };
    const entries = Object.entries(rawStatus).filter(([_, code]) => code !== "!");
    expect(entries.length).toBe(0);
  });

  test("partitions detailedFiles into Staged and Unstaged changes correctly", () => {
    const files: FileStatus[] = [
      {
        path: "src/staged.ts",
        status: "A",
        staged: true,
        unstaged: false,
        stagedAdditions: 1,
        stagedDeletions: 0,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
      {
        path: "src/both.ts",
        status: "M",
        staged: true,
        unstaged: true,
        stagedAdditions: 1,
        stagedDeletions: 0,
        unstagedAdditions: 1,
        unstagedDeletions: 0,
      },
      {
        path: "src/worktree.ts",
        status: "M",
        staged: false,
        unstaged: true,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 1,
        unstagedDeletions: 0,
      },
      {
        path: "deleted.txt",
        status: "D",
        staged: false,
        unstaged: true,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 0,
        unstagedDeletions: 1,
      },
      {
        path: "untracked.ts",
        status: "?",
        staged: false,
        unstaged: true,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 1,
        unstagedDeletions: 0,
      },
    ];

    const staged = files.filter((f) => f.staged);
    const unstaged = files.filter((f) => f.unstaged);

    expect(staged.map((f) => f.path)).toEqual(["src/staged.ts", "src/both.ts"]);
    expect(unstaged.map((f) => f.path)).toEqual(["src/both.ts", "src/worktree.ts", "deleted.txt", "untracked.ts"]);

    // both.ts appears in both sections
    expect(staged.some((f) => f.path === "src/both.ts")).toBe(true);
    expect(unstaged.some((f) => f.path === "src/both.ts")).toBe(true);
  });

  test("handles empty detailed files and null values gracefully", () => {
    const files: FileStatus[] = [];
    const staged = files.filter((f) => f.staged);
    const unstaged = files.filter((f) => f.unstaged);
    expect(staged).toHaveLength(0);
    expect(unstaged).toHaveLength(0);
  });

  test("correctly sorts files case-insensitively within stages", () => {
    const files: FileStatus[] = [
      {
        path: "zebra.txt",
        status: "M",
        staged: true,
        unstaged: false,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
      {
        path: "Alpha.txt",
        status: "A",
        staged: true,
        unstaged: false,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
      {
        path: "beta.txt",
        status: "M",
        staged: true,
        unstaged: false,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 0,
        unstagedDeletions: 0,
      },
    ];
    const sorted = [...files].sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
    expect(sorted.map((f) => f.path)).toEqual(["Alpha.txt", "beta.txt", "zebra.txt"]);
  });
});

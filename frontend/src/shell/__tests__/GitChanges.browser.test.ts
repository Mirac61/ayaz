import { createElement, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { CommitFile, FileStatus } from "../../../bindings/github.com/Mirac61/ayaz/internal/git";
import "../../theme/tokens.css";
import { GitChanges } from "../GitChanges";
import { Picker, type PickerSource } from "../Picker";
import "../shell.css";

const hosts: HTMLElement[] = [];

const mount = (props: Record<string, unknown> = {}) => {
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  createRoot(host).render(
    createElement(GitChanges, {
      status: {},
      branch: "main",
      onOpen() {},
      onDiff() {},
      onLeave() {},
      onLazygit() {},
      ...props,
    }),
  );
  return host;
};

const branchButton = async (host: HTMLElement) =>
  vi.waitFor(() => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Switch branch"]');
    expect(button).not.toBeNull();
    return button!;
  });

afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.remove();
  }
});

// The branch chip opens the picker (<Space>gb), the one popup that lists the branches and offers a new one for a name
// no branch has; the panel keeps no list of its own.
test("the branch chip opens the branch picker", async () => {
  const onBranch = vi.fn();
  const host = mount({ onBranch });
  const button = await branchButton(host);
  expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  expect(button.getAttribute("aria-expanded")).toBeNull();

  button.click();
  await vi.waitFor(() => expect(onBranch).toHaveBeenCalledTimes(1));

  // Without a handler there is nothing to open, but the branch still shows.
  const off = mount();
  expect((await branchButton(off)).disabled).toBe(true);
});

test("the push and pull buttons count the commits that wait", async () => {
  const onPush = vi.fn(async () => {});
  const onPull = vi.fn(async () => {});
  const host = mount({ onPush, onPull, ahead: 3, behind: 2 });
  const push = await vi.waitFor(() => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Push"]');
    expect(button).not.toBeNull();
    return button!;
  });
  const pull = host.querySelector<HTMLButtonElement>('[aria-label="Pull"]')!;
  // The counts live in the statusline and the tooltips, not next to the branch.
  expect(host.querySelector(".branch-distance")).toBeNull();
  expect(push.title).toBe("Push 3 commits to the remote");
  expect(pull.title).toBe("Pull 2 commits from the remote");

  const clean = mount({ onPush, onPull });
  await vi.waitFor(() => expect(clean.querySelector('[aria-label="Push"]')).not.toBeNull());
  expect(clean.querySelector<HTMLButtonElement>('[aria-label="Push"]')!.title).toBe("Push commits to the remote");
});

test("the changed count in the statusline asks for the Changes page", async () => {
  localStorage.setItem("ayaz.gitPage", "history");
  try {
    // Without a request the panel opens where it was left: on History.
    const plain = mount({ loadLog: async () => [], pageRequest: 0 });
    await vi.waitFor(() => {
      expect(plain.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("History");
    });

    const onPageRequest = vi.fn();
    const asked = mount({ loadLog: async () => [], pageRequest: 1, onPageRequest });
    await vi.waitFor(() => {
      expect(asked.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Changes");
    });
    // The panel says the request is served, so the caller drops it and it cannot replay over a later pick.
    expect(onPageRequest).toHaveBeenCalledTimes(1);
  } finally {
    localStorage.removeItem("ayaz.gitPage");
  }
});

test("the commit dock stays disabled until there is a message and a staged change", async () => {
  const onCommit = vi.fn(async () => {});
  const staged: FileStatus[] = [
    {
      path: "src/a.ts",
      status: "M",
      staged: true,
      unstaged: false,
      stagedAdditions: 3,
      stagedDeletions: 1,
      unstagedAdditions: 0,
      unstagedDeletions: 0,
    },
  ];
  const host = mount({ detailedFiles: staged, onCommit });

  const input = await vi.waitFor(() => {
    const area = host.querySelector<HTMLTextAreaElement>(".git-commit-input");
    expect(area).not.toBeNull();
    return area!;
  });
  const button = host.querySelector<HTMLButtonElement>(".git-commit-btn")!;
  expect(button.disabled).toBe(true);

  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Polish the git view");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(button.disabled).toBe(false));

  button.click();
  await vi.waitFor(() => expect(onCommit).toHaveBeenCalledWith("Polish the git view"));
});

test("typing in the commit box never triggers panel shortcuts", async () => {
  const onDiscardFile = vi.fn();
  const onStageFile = vi.fn();
  const changed: FileStatus[] = [
    {
      path: "src/a.ts",
      status: "M",
      staged: false,
      unstaged: true,
      stagedAdditions: 0,
      stagedDeletions: 0,
      unstagedAdditions: 2,
      unstagedDeletions: 1,
    },
  ];
  const host = mount({ detailedFiles: changed, onDiscardFile, onStageFile, onCommit: vi.fn() });
  const input = await vi.waitFor(() => {
    const area = host.querySelector<HTMLTextAreaElement>(".git-commit-input");
    expect(area).not.toBeNull();
    return area!;
  });
  input.focus();
  // "fix typo" contains x and y: the panel used to open the discard prompt and then discard the cursor file.
  for (const key of ["f", "i", "x", " ", "t", "y", "p", "o", "s", "a"]) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  }
  await new Promise((r) => setTimeout(r, 0));
  expect(onDiscardFile).not.toHaveBeenCalled();
  expect(onStageFile).not.toHaveBeenCalled();
  expect(host.querySelector(".git-confirm-discard")).toBeNull();
});

test("Escape from commit textarea cancels pending discard prompt before panel d views diff", async () => {
  const onDiscardFile = vi.fn();
  const onDiff = vi.fn();
  const changed: FileStatus[] = [
    {
      path: "src/a.ts",
      status: "M",
      staged: false,
      unstaged: true,
      stagedAdditions: 0,
      stagedDeletions: 0,
      unstagedAdditions: 2,
      unstagedDeletions: 1,
    },
  ];
  const host = mount({ detailedFiles: changed, onDiscardFile, onDiff, onCommit: vi.fn() });
  const panel = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".git-changes");
    expect(el).not.toBeNull();
    return el!;
  });
  panel.focus();
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());

  const input = host.querySelector<HTMLTextAreaElement>(".git-commit-input")!;
  input.focus();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).toBeNull());

  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true }));
  await vi.waitFor(() => expect(onDiff).toHaveBeenCalledWith("src/a.ts"));
  expect(onDiscardFile).not.toHaveBeenCalled();
});

test("the picker filter tabs switch between All, Local, Open, and Merged", async () => {
  const branches = [
    { name: "main", remote: false, merged: false },
    { name: "feat/open", remote: false, merged: false },
    { name: "feat/done", remote: false, merged: true },
    { name: "origin/feat/remote-open", remote: true, merged: false },
  ];
  const source: PickerSource = {
    title: "Switch or create branch",
    filters: [
      { id: "all", label: "All" },
      { id: "local", label: "Local" },
      { id: "open", label: "Open" },
      { id: "merged", label: "Merged" },
    ],
    query: async (_q, _u, filter = "all") =>
      branches
        .filter((b) => {
          if (filter === "local") {
            return !b.remote;
          }
          if (filter === "open") {
            return !b.merged;
          }
          if (filter === "merged") {
            return b.merged;
          }
          return true;
        })
        .map((b) => ({ label: b.name })),
    pick: () => {},
  };
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  createRoot(host).render(createElement(Picker, { source, onClose: () => {} }));

  const labels = () => Array.from(host.querySelectorAll<HTMLElement>(".picker-item .picker-label")).map((el) => el.textContent);
  await vi.waitFor(() => expect(labels()).toHaveLength(4));

  const tab = (name: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>(".picker-filter")).find((b) => b.textContent === name)!;
  const clickTab = (name: string) => tab(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

  clickTab("Local");
  await vi.waitFor(() => expect(labels()).toEqual(["main", "feat/open", "feat/done"]));

  clickTab("Open");
  await vi.waitFor(() => expect(labels()).toEqual(["main", "feat/open", "origin/feat/remote-open"]));

  clickTab("Merged");
  await vi.waitFor(() => expect(labels()).toEqual(["feat/done"]));

  // ArrowLeft / ArrowRight on empty search switches filters too.
  const input = host.querySelector<HTMLInputElement>(".picker-input")!;
  input.focus();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await vi.waitFor(() => expect(labels()).toEqual(["main", "feat/open", "feat/done", "origin/feat/remote-open"]));

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await vi.waitFor(() => expect(labels()).toEqual(["feat/done"]));
});

test("the picker action button runs without closing and refreshes the list", async () => {
  let items = [
    { name: "main", merged: false },
    { name: "feat/done", merged: true },
  ];
  const onDelete = vi.fn(async (name: string) => {
    items = items.filter((i) => i.name !== name);
  });
  const source: PickerSource = {
    title: "Switch or create branch",
    query: async () =>
      items.map((b) => ({
        label: b.name,
        action: b.merged ? { label: "Delete", run: () => onDelete(b.name) } : undefined,
      })),
    pick: () => {},
  };
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  createRoot(host).render(createElement(Picker, { source, onClose }));

  const btn = await vi.waitFor(() => {
    const el = host.querySelector<HTMLButtonElement>(".picker-action");
    expect(el).not.toBeNull();
    return el!;
  });
  btn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

  await vi.waitFor(() => expect(onDelete).toHaveBeenCalledWith("feat/done"));
  await vi.waitFor(() => expect(host.querySelectorAll(".picker-item")).toHaveLength(1));
  expect(onClose).not.toHaveBeenCalled();
});

test("typing in the commit box cannot confirm an open discard prompt", async () => {
  const onDiscardFile = vi.fn();
  const changed: FileStatus[] = [
    {
      path: "src/a.ts",
      status: "M",
      staged: false,
      unstaged: true,
      stagedAdditions: 0,
      stagedDeletions: 0,
      unstagedAdditions: 2,
      unstagedDeletions: 1,
    },
  ];
  const host = mount({ detailedFiles: changed, onDiscardFile, onCommit: vi.fn() });
  const panel = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".git-changes");
    expect(el).not.toBeNull();
    return el!;
  });
  panel.focus();
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());
  // The prompt takes the focus, so its own keys still work while the commit box keeps its text.
  expect(document.activeElement?.textContent).toContain("Discard");

  const input = host.querySelector<HTMLTextAreaElement>(".git-commit-input")!;
  input.focus();
  for (const key of ["f", "i", "x", " ", "t", "y", "p", "o", "Enter"]) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  }
  await new Promise((r) => setTimeout(r, 0));
  expect(onDiscardFile).not.toHaveBeenCalled();
  expect(host.querySelector(".git-confirm-discard")).not.toBeNull();
});

test("closing the discard prompt restores focus to the panel for shortcuts", async () => {
  const onStageFile = vi.fn();
  const changed: FileStatus[] = [
    {
      path: "src/a.ts",
      status: "M",
      staged: false,
      unstaged: true,
      stagedAdditions: 0,
      stagedDeletions: 0,
      unstagedAdditions: 2,
      unstagedDeletions: 1,
    },
  ];
  const host = mount({ detailedFiles: changed, onStageFile, onDiscardFile: vi.fn() });
  const panel = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".git-changes");
    expect(el).not.toBeNull();
    return el!;
  });
  panel.focus();
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());

  const cancel = host.querySelector<HTMLButtonElement>(".git-confirm-btn:not(.danger)")!;
  cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).toBeNull());
  expect(document.activeElement).toBe(panel);

  (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
  await vi.waitFor(() => expect(onStageFile).toHaveBeenCalledWith("src/a.ts"));
});

const commit = (hash: string, parents: string[], subject: string, refs: string[] = []) => ({
  hash,
  short: hash.slice(0, 7),
  author: "Ada",
  time: 1_700_000_000,
  subject,
  parents,
  refs,
});

const LOG = [
  commit("c3c3c3c3", ["b2b2b2b2"], "Third", ["HEAD -> main"]),
  commit("b2b2b2b2", ["a1a1a1a1"], "Second", ["origin/main"]),
  commit("a1a1a1a1", [], "First"),
];

const press = (el: HTMLElement, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

const unstaged: FileStatus[] = [
  {
    path: "src/a.ts",
    status: "M",
    staged: false,
    unstaged: true,
    stagedAdditions: 0,
    stagedDeletions: 0,
    unstagedAdditions: 2,
    unstagedDeletions: 1,
  },
];

describe("History page", () => {
  beforeEach(() => localStorage.setItem("ayaz.gitPage", "history"));
  afterEach(() => localStorage.removeItem("ayaz.gitPage"));

  const rows = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>(".git-history-row"));

  test("shows commit rows with refs and a title, without changes or the commit box", async () => {
    const loadLog = vi.fn(async () => LOG);
    const host = mount({ loadLog, detailedFiles: unstaged, onCommit() {} });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(loadLog).toHaveBeenCalledWith(false);
    expect(rows(host)[0].textContent).toContain("Third");
    expect(rows(host)[0].textContent).toContain("HEAD -> main");
    expect(rows(host)[1].textContent).toContain("origin/main");
    expect(rows(host)[0].title).toContain("Ada");
    expect(rows(host)[0].title).toContain("c3c3c3c");
    expect(rows(host)[0].querySelector("svg circle")).not.toBeNull();
    expect(host.querySelector(".git-changes-list")).toBeNull();
    expect(host.querySelector(".git-commit-box")).toBeNull();
  });

  test("a long history draws only the rows near the viewport, and scrolling brings the rest", async () => {
    const many = Array.from({ length: 2000 }, (_, n) =>
      commit(`h${String(n).padStart(8, "0")}`, n < 1999 ? [`h${String(n + 1).padStart(8, "0")}`] : [], `Commit ${n}`),
    );
    const host = mount({ loadLog: async () => many });
    await vi.waitFor(() => expect(host.querySelector(".git-history-list")).not.toBeNull());
    const list = host.querySelector<HTMLElement>(".git-history-list")!;
    // no stylesheet here: give the list the height and the scrolling it has in the app
    list.style.cssText = "height: 220px; overflow-y: auto; flex: none";
    await vi.waitFor(() => expect(rows(host).length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(rows(host).length).toBeLessThan(120));
    expect(rows(host)[0].textContent).toContain("Commit 0");
    list.scrollTop = list.scrollHeight;
    await vi.waitFor(() => expect(rows(host).pop()?.textContent).toContain("Commit 1999"));
    expect(rows(host).length).toBeLessThan(120);
    // the spacers keep the scroll height of all rows
    expect(list.scrollHeight).toBe(2000 * 22);

    // keys move the cursor out of the drawn rows: the list follows and draws the row under it
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    list.scrollTop = 0;
    await vi.waitFor(() => expect(rows(host)[0].textContent).toContain("Commit 0"));
    press(panel, "G");
    await vi.waitFor(() => expect(rows(host).find((r) => r.classList.contains("cursor"))?.textContent).toContain("Commit 1999"));
    press(panel, "g");
    press(panel, "g");
    await vi.waitFor(() => expect(rows(host).find((r) => r.classList.contains("cursor"))?.textContent).toContain("Commit 0"));
  });

  test("y and o act on the commit under the cursor", async () => {
    const onCommitAction = vi.fn();
    const host = mount({ loadLog: async () => LOG, onCommitAction });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    press(panel, "j");
    await vi.waitFor(() => expect(rows(host)[1].classList.contains("cursor")).toBe(true));
    press(panel, "y");
    press(panel, "o");
    expect(onCommitAction.mock.calls).toEqual([
      ["copy", LOG[1]],
      ["open", LOG[1]],
    ]);
  });

  test("Enter and a click open a commit's files; Enter on a file opens its diff", async () => {
    const files = [
      { status: "M", path: "src/a.ts", oldPath: "" },
      { status: "R", path: "src/new.ts", oldPath: "src/old.ts" },
    ];
    const loadCommitFiles = vi.fn(async () => files);
    const onOpenRev = vi.fn();
    const host = mount({ loadLog: async () => LOG, loadCommitFiles, onOpenRev });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    press(panel, "Enter");
    await vi.waitFor(() => expect(rows(host)).toHaveLength(5));
    expect(loadCommitFiles).toHaveBeenCalledWith("c3c3c3c3");
    expect(rows(host)[0].getAttribute("aria-expanded")).toBe("true");
    expect(rows(host)[2].textContent).toContain("src/old.ts → src/new.ts");
    press(panel, "j");
    await vi.waitFor(() => expect(rows(host)[1].classList.contains("cursor")).toBe(true));
    press(panel, "x");
    expect(host.querySelector(".git-confirm-discard")).toBeNull();
    press(panel, "Enter");
    expect(onOpenRev).toHaveBeenCalledWith("c3c3c3c3", files[0]);
    rows(host)[0].click();
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
  });

  test("a commit whose files cannot be read reports it and stays closed", async () => {
    const onError = vi.fn();
    const loadCommitFiles = vi.fn().mockRejectedValue(new Error("boom"));
    const host = mount({ loadLog: async () => LOG, loadCommitFiles, onError });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    rows(host)[0].click();
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(rows(host)).toHaveLength(3);
  });

  test("a second Enter while the files load shares the request and cannot reopen a collapsed commit", async () => {
    const files: CommitFile[] = [{ status: "M", path: "src/a.ts", oldPath: "" }];
    const pending: ((f: CommitFile[]) => void)[] = [];
    const loadCommitFiles = vi.fn(() => new Promise<CommitFile[]>((r) => pending.push(r)));
    const host = mount({ loadLog: async () => LOG, loadCommitFiles });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    rows(host)[0].click();
    rows(host)[0].click();
    expect(loadCommitFiles).toHaveBeenCalledTimes(1);
    pending.forEach((r) => r(files));
    await vi.waitFor(() => expect(rows(host)).toHaveLength(4));
    rows(host)[0].click(); // collapse
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(rows(host)).toHaveLength(3);
  });

  test("a refreshed log keeps the cursor on the same commit", async () => {
    const more = [commit("d4d4d4d4", ["c3c3c3c3"], "Fourth"), ...LOG];
    let calls = 0;
    const loadLog = vi.fn(async () => (++calls === 1 ? LOG : more));
    const host = document.body.appendChild(document.createElement("div"));
    hosts.push(host);
    const Wrap = () => {
      const [rev, setRev] = useState(0);
      return createElement(
        Fragment,
        null,
        createElement("button", { id: "bump", onClick: () => setRev(rev + 1) }),
        createElement(GitChanges, {
          status: {},
          branch: "main",
          onOpen() {},
          onDiff() {},
          onLeave() {},
          onLazygit() {},
          loadLog,
          gitRev: rev,
        }),
      );
    };
    createRoot(host).render(createElement(Wrap));
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "j");
    await vi.waitFor(() => expect(rows(host)[1].classList.contains("cursor")).toBe(true));
    host.querySelector<HTMLButtonElement>("#bump")!.click();
    await vi.waitFor(() => expect(rows(host)).toHaveLength(4));
    // "Second" moved from row 1 to row 2, and the cursor follows it
    await vi.waitFor(() => expect(rows(host)[2].classList.contains("cursor")).toBe(true));
    expect(rows(host)[2].textContent).toContain("Second");
  });

  test("Changes is the default page; H switches and the page is kept", async () => {
    localStorage.removeItem("ayaz.gitPage");
    const loadLog = vi.fn(async () => LOG);
    const host = mount({ loadLog, detailedFiles: unstaged });
    await vi.waitFor(() => expect(host.querySelector(".git-changes-list")).not.toBeNull());
    expect(loadLog).not.toHaveBeenCalled();
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "H");
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(localStorage.getItem("ayaz.gitPage")).toBe("history");
    host.querySelector<HTMLButtonElement>('[role="tab"]')!.click();
    await vi.waitFor(() => expect(host.querySelector(".git-changes-list")).not.toBeNull());
    expect(rows(host)).toHaveLength(0);
  });

  // With tabs the count sits in the Changes tab, and the header only shows to tell staged and unstaged apart.
  test("the Changes tab carries the count; stage all sits next to the branch", async () => {
    localStorage.removeItem("ayaz.gitPage");
    const onStageAll = vi.fn(async () => {});
    const host = mount({ loadLog: vi.fn(async () => LOG), detailedFiles: unstaged, onStageAll });
    await vi.waitFor(() => expect(host.querySelector(".git-page-count")?.textContent).toBe(String(unstaged.length)));
    expect(host.querySelector(".git-section-header")).toBeNull();
    host.querySelector<HTMLButtonElement>('[aria-label="Stage all changes"]')!.click();
    await vi.waitFor(() => expect(onStageAll).toHaveBeenCalledTimes(1));
    const both = mount({
      loadLog: vi.fn(async () => LOG),
      detailedFiles: [...unstaged, { ...unstaged[0], path: "s.go", staged: true, unstaged: false }],
    });
    await vi.waitFor(() => expect(both.querySelectorAll(".git-section-header")).toHaveLength(2));
  });

  test("file actions have screen-reader names that include the target path", async () => {
    const host = mount({ detailedFiles: unstaged });
    await vi.waitFor(() => expect(host.querySelector(".git-icon-btn")).not.toBeNull());
    expect(host.querySelector('[aria-label="Stage changes for src/a.ts"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Discard changes for src/a.ts"]')).not.toBeNull();

    const staged = mount({ detailedFiles: [{ ...unstaged[0], staged: true, unstaged: false }] });
    await vi.waitFor(() => expect(staged.querySelector('[aria-label="Unstage changes for src/a.ts"]')).not.toBeNull());
  });

  test("hidden history: no switcher, no git log, H does nothing", async () => {
    const loadLog = vi.fn(async () => LOG);
    const host = mount({ loadLog, historyHidden: true, detailedFiles: unstaged });
    await vi.waitFor(() => expect(host.querySelector(".git-changes-list")).not.toBeNull());
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "H");
    await new Promise((r) => setTimeout(r, 20));
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector(".git-history")).toBeNull();
    expect(loadLog).not.toHaveBeenCalled();
  });

  test("graph lines off lists the commits without the graph", async () => {
    const host = mount({ loadLog: async () => LOG, graphLines: false });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(host.querySelector(".git-graph")).toBeNull();
  });

  test("the view menu toggles graph lines and hides the history", async () => {
    const onToggleGraph = vi.fn();
    const onToggleHistory = vi.fn();
    const host = mount({ loadLog: async () => LOG, onToggleGraph, onToggleHistory });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    for (const label of ["graph lines", "Hide history"]) {
      host.querySelector<HTMLButtonElement>('[aria-label="History view options"]')!.click();
      const item = await vi.waitFor(() => {
        const found = Array.from(host.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent?.includes(label));
        expect(found).toBeDefined();
        return found!;
      });
      item.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(host.querySelector('[role="menu"]')).toBeNull());
    }
    expect(onToggleGraph).toHaveBeenCalledTimes(1);
    expect(onToggleHistory).toHaveBeenCalledTimes(1);
  });

  test("A loads all branches", async () => {
    const loadLog = vi.fn(async (all: boolean) => (all ? LOG : LOG.slice(0, 1)));
    const host = mount({ loadLog });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(1));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "A");
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(loadLog).toHaveBeenLastCalledWith(true);
  });

  test("reloads when gitRev changes", async () => {
    const loadLog = vi.fn(async () => LOG);
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const render = (gitRev: number) =>
      root.render(
        createElement(GitChanges, {
          status: {},
          branch: "main",
          onOpen() {},
          onDiff() {},
          onLeave() {},
          onLazygit() {},
          loadLog,
          gitRev,
        }),
      );
    render(0);
    await vi.waitFor(() => expect(loadLog).toHaveBeenCalledTimes(1));
    render(1);
    await vi.waitFor(() => expect(loadLog).toHaveBeenCalledTimes(2));
    root.unmount();
  });

  test("a failed load keeps the section with a retry", async () => {
    const loadLog = vi.fn(async () => LOG).mockRejectedValueOnce(new Error("boom"));
    const host = mount({ loadLog });
    await vi.waitFor(() => expect(host.querySelector("[role=alert]")).not.toBeNull());
    host.querySelector<HTMLButtonElement>("[role=alert] button")!.click();
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  test("Enter on a history button is left to the button", async () => {
    const host = mount({ loadLog: async () => LOG });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    host.querySelector('[role="tab"]')!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  test("no repository: no switcher; no commits: says so", async () => {
    const loadLog = vi.fn(async () => []);
    const none = mount({ loadLog, branch: "" });
    const empty = mount({ loadLog });
    await vi.waitFor(() => expect(empty.textContent).toContain("No commits yet"));
    expect(none.querySelector('[role="tablist"]')).toBeNull();
    expect(loadLog).toHaveBeenCalledTimes(1);
  });

  test("change keys do nothing on the history page", async () => {
    const onDiscardFile = vi.fn();
    const onStageFile = vi.fn();
    const onStageAll = vi.fn();
    const onUnstageAll = vi.fn();
    const onOpen = vi.fn();
    const onDiff = vi.fn();
    const host = mount({
      loadLog: async () => LOG,
      detailedFiles: unstaged,
      onDiscardFile,
      onStageFile,
      onStageAll,
      onUnstageAll,
      onOpen,
      onDiff,
    });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "G");
    await vi.waitFor(() => expect(rows(host)[2].classList.contains("cursor")).toBe(true));
    for (const key of ["x", "X", "s", "a", "+", "u", "-", "o", "d", "D", "Enter"]) {
      press(panel, key);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(host.querySelector(".git-confirm-discard")).toBeNull();
    for (const fn of [onDiscardFile, onStageFile, onStageAll, onUnstageAll, onOpen, onDiff]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("Stash page", () => {
  beforeEach(() => localStorage.setItem("ayaz.gitPage", "stash"));
  afterEach(() => localStorage.removeItem("ayaz.gitPage"));

  const entry = { hash: "h1", message: "On main: first", time: 1_700_000_000 };
  test("the note survives a look at another page", async () => {
    const host = mount({ loadStashes: async () => [], onStash: vi.fn(async () => true) });
    const note = () => host.querySelector<HTMLInputElement>('[aria-label="Stash note"]');
    const tab = (name: string) =>
      [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === name)!;
    await vi.waitFor(() => expect(note()).not.toBeNull());
    await userEvent.type(note()!, "half done");
    tab("Changes").click();
    await vi.waitFor(() => expect(note()).toBeNull());
    tab("Stash").click();
    await vi.waitFor(() => expect(note()?.value).toBe("half done"));
  });

  const rows = (host: HTMLElement) => host.querySelectorAll(".git-stash-row");
  const open = async (props: Record<string, unknown> = {}) => {
    const onStash = vi.fn(async () => true);
    const host = mount({ loadStashes: async () => [entry], onStash, ...props });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(1));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    return { host, panel, onStash };
  };

  test("p brings back, a applies; delete asks first", async () => {
    const { host, panel, onStash } = await open();
    press(panel, "p");
    await vi.waitFor(() => expect(onStash).toHaveBeenLastCalledWith("pop", "h1"));
    await new Promise((r) => setTimeout(r, 20));
    press(panel, "a");
    await vi.waitFor(() => expect(onStash).toHaveBeenLastCalledWith("apply", "h1"));
    await new Promise((r) => setTimeout(r, 20));

    press(panel, "x");
    await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());
    press(panel, "Escape");
    await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).toBeNull());
    expect(onStash).toHaveBeenCalledTimes(2);

    press(panel, "x");
    await vi.waitFor(() => expect(host.querySelector(".git-confirm-btn.danger")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".git-confirm-btn.danger")!.click();
    await vi.waitFor(() => expect(onStash).toHaveBeenLastCalledWith("drop", "h1"));
    await new Promise((r) => setTimeout(r, 20));

    // Enter on the panel answers the question too
    press(panel, "x");
    await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());
    press(panel, "Enter");
    await vi.waitFor(() => expect(onStash).toHaveBeenCalledTimes(4));
  });

  test("Stash changes needs changes and sends the note", async () => {
    const clean = await open();
    expect(clean.host.querySelector<HTMLButtonElement>(".git-stash-new button")!.disabled).toBe(true);

    const { host, onStash } = await open({ detailedFiles: unstaged });
    const note = host.querySelector<HTMLInputElement>(".git-stash-note")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(note, "wip");
    note.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    host.querySelector<HTMLButtonElement>(".git-stash-new button")!.click();
    await vi.waitFor(() => expect(onStash).toHaveBeenLastCalledWith("push", "wip"));
    await vi.waitFor(() => expect(note.value).toBe(""));
  });

  test("a failed push keeps the note", async () => {
    const onStash = vi.fn(async () => false);
    const { host } = await open({ detailedFiles: unstaged, onStash });
    const note = host.querySelector<HTMLInputElement>(".git-stash-note")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(note, "wip");
    note.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    host.querySelector<HTMLButtonElement>(".git-stash-new button")!.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(onStash).toHaveBeenCalledWith("push", "wip");
    expect(note.value).toBe("wip");
  });

  test("Tab moves from Delete to Cancel, Enter then cancels", async () => {
    const { host, panel, onStash } = await open();
    press(panel, "x");
    const button = (sel: string) => host.querySelector<HTMLButtonElement>(sel);
    await vi.waitFor(() => expect(document.activeElement).toBe(button(".git-confirm-btn.danger")));
    await userEvent.tab();
    expect(document.activeElement).toBe(button(".git-confirm-btn:not(.danger)"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(button(".git-confirm-discard")).toBeNull());
    expect(onStash).not.toHaveBeenCalled();
  });
});

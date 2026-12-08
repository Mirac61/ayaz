import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FileStatus } from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import "../theme/tokens.css";
import { GitChanges } from "./GitChanges";
import { Picker, type PickerSource } from "./Picker";
import "./shell.css";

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

describe("History section", () => {
  beforeEach(() => localStorage.removeItem("ayaz.gitHistory"));
  afterEach(() => localStorage.removeItem("ayaz.gitHistory"));

  const rows = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>(".git-history-row"));

  test("shows commit rows with refs and a title, and loads only while open", async () => {
    const loadLog = vi.fn(async () => LOG);
    const host = mount({ loadLog });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    expect(loadLog).toHaveBeenCalledWith(false);
    expect(rows(host)[0].textContent).toContain("Third");
    expect(rows(host)[0].textContent).toContain("HEAD -> main");
    expect(rows(host)[1].textContent).toContain("origin/main");
    expect(rows(host)[0].title).toContain("Ada");
    expect(rows(host)[0].title).toContain("c3c3c3c");
    expect(rows(host)[0].querySelector("svg circle")).not.toBeNull();

    // H folds the section and keeps that for the next mount.
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "H");
    await vi.waitFor(() => expect(rows(host)).toHaveLength(0));
    expect(localStorage.getItem("ayaz.gitHistory")).toBe("closed");
    expect(host.querySelector(".git-history-title")).not.toBeNull();

    const calls = loadLog.mock.calls.length;
    const closed = mount({ loadLog });
    await vi.waitFor(() => expect(closed.querySelector(".git-history-title")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(loadLog.mock.calls.length).toBe(calls);
    expect(rows(closed)).toHaveLength(0);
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
    host.querySelector(".git-history-title")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  test("no repository or no commits: no section", async () => {
    const loadLog = vi.fn(async () => []);
    const none = mount({ loadLog, branch: "" });
    const empty = mount({ loadLog });
    await vi.waitFor(() => expect(loadLog).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(none.querySelector(".git-history")).toBeNull();
    expect(empty.querySelector(".git-history")).toBeNull();
  });

  test("j moves from the changes into the history; x, s, a, u do nothing on a commit row", async () => {
    const onDiscardFile = vi.fn();
    const onStageFile = vi.fn();
    const onStageAll = vi.fn();
    const onUnstageAll = vi.fn();
    const host = mount({
      loadLog: async () => LOG,
      detailedFiles: unstaged,
      onDiscardFile,
      onStageFile,
      onStageAll,
      onUnstageAll,
    });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();
    press(panel, "j");
    await vi.waitFor(() => expect(rows(host)[0].classList.contains("cursor")).toBe(true));
    for (const key of ["x", "X", "s", "a", "+", "u", "-"]) {
      press(panel, key);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(host.querySelector(".git-confirm-discard")).toBeNull();
    expect(onDiscardFile).not.toHaveBeenCalled();
    expect(onStageFile).not.toHaveBeenCalled();
    expect(onStageAll).not.toHaveBeenCalled();
    expect(onUnstageAll).not.toHaveBeenCalled();

    // k goes back to the change, where x asks as before.
    press(panel, "k");
    await vi.waitFor(() => expect(rows(host)[0].classList.contains("cursor")).toBe(false));
    press(panel, "x");
    await vi.waitFor(() => expect(host.querySelector(".git-confirm-discard")).not.toBeNull());
  });

  test("k moves at once after G and folding or filtering shrinks the list", async () => {
    const twoChanges: FileStatus[] = [
      ...unstaged,
      {
        path: "src/b.ts",
        status: "M",
        staged: false,
        unstaged: true,
        stagedAdditions: 0,
        stagedDeletions: 0,
        unstagedAdditions: 1,
        unstagedDeletions: 0,
      },
    ];
    const host = mount({
      loadLog: async () => LOG,
      detailedFiles: twoChanges,
    });
    await vi.waitFor(() => expect(rows(host)).toHaveLength(3));
    const panel = host.querySelector<HTMLElement>(".git-changes")!;
    panel.focus();

    // Jump to the last commit, fold history, then one k must step from file 2 to file 1.
    press(panel, "G");
    await vi.waitFor(() => expect(rows(host)[2].classList.contains("cursor")).toBe(true));
    press(panel, "H");
    await vi.waitFor(() => expect(rows(host)).toHaveLength(0));
    const items = () => Array.from(host.querySelectorAll<HTMLElement>(".git-change-row"));
    expect(items()[1].classList.contains("cursor")).toBe(true);
    press(panel, "k");
    await vi.waitFor(() => expect(items()[0].classList.contains("cursor")).toBe(true));
  });
});

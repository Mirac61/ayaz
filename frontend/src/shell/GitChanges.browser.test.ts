import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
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

import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { FileStatus } from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import "../theme/tokens.css";
import { GitChanges } from "./GitChanges";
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

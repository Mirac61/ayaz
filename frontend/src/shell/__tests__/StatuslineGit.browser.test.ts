import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { StatuslineGit } from "../StatuslineGit";

const hosts: HTMLElement[] = [];

const mount = (props: Partial<Parameters<typeof StatuslineGit>[0]> = {}) => {
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  flushSync(() =>
    createRoot(host).render(
      createElement(StatuslineGit, {
        changes: 0,
        ahead: 0,
        behind: 0,
        onChanges() {},
        onPush() {},
        onPull() {},
        ...props,
      }),
    ),
  );
  return host;
};

const labels = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.getAttribute("aria-label"));

const byLabel = (host: HTMLElement, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.remove();
  }
});

test("shows the changed count and a push while commits are ahead", () => {
  const host = mount({ changes: 7, ahead: 3 });
  expect(labels(host)).toEqual(["7 changed paths", "Push 3 commits"]);
  expect(byLabel(host, "7 changed paths")!.textContent).toBe("±7");
  const push = byLabel(host, "Push 3 commits")!;
  expect(push.title).toBe("Push 3 commits to the remote");
  // The count stands next to the arrow, so the field says how many wait.
  expect(push.querySelector(".count")!.textContent).toBe("3");
});

test("a pull appears only when the branch is behind", () => {
  const host = mount({ behind: 1 });
  expect(labels(host)).toEqual(["Pull 1 commit"]);
  expect(byLabel(host, "Pull 1 commit")!.querySelector(".count")!.textContent).toBe("1");
  expect(byLabel(host, "Pull 1 commit")!.title).toBe("Pull 1 commit from the remote");
});

test("a clean tree in sync shows nothing", () => {
  expect(labels(mount())).toEqual([]);
});

test("each field calls its own handler", async () => {
  const onChanges = vi.fn();
  const onPush = vi.fn();
  const onPull = vi.fn();
  const host = mount({ changes: 1, ahead: 1, behind: 1, onChanges, onPush, onPull });

  await userEvent.click(byLabel(host, "1 changed path")!);
  await userEvent.click(byLabel(host, "Push 1 commit")!);
  await userEvent.click(byLabel(host, "Pull 1 commit")!);

  expect(onChanges).toHaveBeenCalledTimes(1);
  expect(onPush).toHaveBeenCalledTimes(1);
  expect(onPull).toHaveBeenCalledTimes(1);
});

// A pointer press keeps the editor focus; the same field still works from Tab with Enter.
test("a field runs from the keyboard too, and a pointer click runs it once", async () => {
  const onPush = vi.fn();
  const host = mount({ ahead: 2, onPush });
  const push = byLabel(host, "Push 2 commits")!;
  expect(push.tabIndex).toBe(0);
  push.focus();
  expect(document.activeElement).toBe(push);

  await userEvent.keyboard("{Enter}");
  expect(onPush).toHaveBeenCalledTimes(1);

  await userEvent.click(push);
  expect(onPush).toHaveBeenCalledTimes(2);
});

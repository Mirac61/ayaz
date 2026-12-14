import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
import { StartSetup } from "../StartSetup";

const mount = () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  return {
    root,
    done: () => {
      root.unmount();
      host.remove();
    },
  };
};
const radio = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (t) => t.getAttribute("aria-label") === name || t.textContent === name,
  )!;
const button = (start: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(start))!;
const esc = () =>
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
const windowBg = () => getComputedStyle(document.documentElement).getPropertyValue("--bg-0").trim();

test("the page offers six themes, shortcuts, vim, editor and agent rows, and Finish passes every answer", async () => {
  const finish = vi.fn(async () => {});
  const { root, done } = mount();
  const bg = windowBg();
  try {
    root.render(createElement(StartSetup, { finish, later() {}, restoreFocus() {} }));
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    const themes = [...document.querySelectorAll(".setup-themes [role=radio]")].map((t) => t.getAttribute("aria-label"));
    expect(themes).toEqual(["Frostnacht", "Graphite", "Kanagawa", "Tokyo Night", "Catppuccin Mocha", "Gruvbox Dark"]);
    expect(radio("Frostnacht").getAttribute("aria-checked")).toBe("true");
    // it covers the whole window
    expect(document.querySelector<HTMLElement>(".setup")!.getBoundingClientRect().width).toBe(window.innerWidth);

    // each sample wears its own theme's colours, not the window's
    const sampleBg = (name: string) => getComputedStyle(radio(name).querySelector(".setup-sample")!).backgroundColor;
    expect(sampleBg("Gruvbox Dark")).not.toBe(sampleBg("Frostnacht"));

    radio("Kanagawa").click();
    // the window follows the pick at once
    await vi.waitFor(() => expect(windowBg()).not.toBe(bg));
    radio("VS Code").click();
    const vim = document.querySelector<HTMLElement>('[role="switch"][aria-label="Vim mode"]')!;
    const vimWas = vim.getAttribute("aria-checked") === "true";
    vim.click();
    document.querySelector<HTMLButtonElement>('[aria-label="Larger"]')!.click();
    radio("OpenCode").click();
    await vi.waitFor(() => expect(radio("OpenCode").getAttribute("aria-checked")).toBe("true"));

    button("Finish setup").click();
    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({ theme: "kanagawa", preset: "vscode", vim: !vimWas, fontSize: 14, agent: "opencode acp" }),
    );
  } finally {
    done();
  }
  // leaving the page puts the window's theme back; after a real Finish settings.json names the new one
  expect(windowBg()).toBe(bg);
});

test("arrow keys move the theme, Esc and Skip put the page off without a choice", async () => {
  const finish = vi.fn(async () => {});
  const later = vi.fn();
  const { root, done } = mount();
  try {
    root.render(createElement(StartSetup, { finish, later, restoreFocus() {} }));
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    radio("Frostnacht").focus();
    radio("Frostnacht").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(radio("Graphite").getAttribute("aria-checked")).toBe("true"));
    expect(document.activeElement).toBe(radio("Graphite"));

    esc();
    await vi.waitFor(() => expect(later).toHaveBeenCalledTimes(1));
    button("Skip for now").click();
    expect(later).toHaveBeenCalledTimes(2);
    expect(finish).not.toHaveBeenCalled();
  } finally {
    done();
  }
});

test("Cmd/Ctrl+Enter finishes, a failed save keeps the page, a click outside (a toast) does not close it", async () => {
  let fail = true;
  const finish = vi.fn(async () => {
    if (fail) {
      throw new Error("settings.json changed meanwhile");
    }
  });
  const later = vi.fn();
  const { root, done } = mount();
  try {
    root.render(
      createElement(StartSetup, {
        finish: (c) =>
          finish()
            .catch(() => {})
            .then(() => void c),
        later,
        restoreFocus() {},
      }),
    );
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    // the theme that settings.json names has the focus, not "Finish setup"
    expect(document.activeElement).toBe(radio("Frostnacht"));

    radio("Frostnacht").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(document.querySelector(".setup")).not.toBeNull();
    // the page can be finished again after the failure
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>(".setup-btn.save")!.disabled).toBe(false));

    // something outside the page's tree, like a toast
    const toast = document.body.appendChild(document.createElement("div"));
    toast.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    toast.remove();
    await new Promise((r) => setTimeout(r, 50));
    expect(later).not.toHaveBeenCalled();
    expect(document.querySelector(".setup")).not.toBeNull();
    fail = false;
  } finally {
    done();
  }
});

test("when the page closes the focus goes where the window asks for it", async () => {
  const restoreFocus = vi.fn();
  const { root, done } = mount();
  try {
    root.render(createElement(StartSetup, { finish: async () => {}, later() {}, restoreFocus }));
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    root.render(createElement("div"));
    await vi.waitFor(() => expect(document.querySelector(".setup")).toBeNull());
    expect(restoreFocus).toHaveBeenCalled();
  } finally {
    done();
  }
});

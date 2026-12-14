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
const tile = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((t) => t.textContent?.includes(name))!;
const esc = () =>
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

test("the first-start page offers three key sets, Vim / Neovim on, and Finish passes the chosen one", async () => {
  const finish = vi.fn(async () => {});
  const { root, done } = mount();
  try {
    root.render(createElement(StartSetup, { finish, later() {}, restoreFocus() {} }));
    await vi.waitFor(() => expect(document.querySelectorAll('[role="radio"]')).toHaveLength(3));
    expect([...document.querySelectorAll('[role="radio"]')].map((t) => t.querySelector(".setup-tile-name")?.textContent)).toEqual(
      ["VS Code", "Vim / Neovim", "Plain"],
    );
    // Vim stays the default: it is what Ayaz was before the question
    expect(tile("Vim / Neovim").getAttribute("aria-checked")).toBe("true");

    tile("VS Code").click();
    await vi.waitFor(() => expect(tile("VS Code").getAttribute("aria-checked")).toBe("true"));
    expect(tile("Vim / Neovim").getAttribute("aria-checked")).toBe("false");
    // it covers the whole window
    const page = document.querySelector<HTMLElement>(".setup")!;
    expect(page.getBoundingClientRect().width).toBe(window.innerWidth);

    [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Finish setup"))!.click();
    expect(finish).toHaveBeenCalledWith("vscode");
  } finally {
    done();
  }
});

test("arrow keys move the choice, Esc and Skip put the page off without a choice", async () => {
  const finish = vi.fn(async () => {});
  const later = vi.fn();
  const { root, done } = mount();
  try {
    root.render(createElement(StartSetup, { finish, later, restoreFocus() {} }));
    await vi.waitFor(() => expect(tile("Vim / Neovim")).toBeDefined());
    tile("Vim / Neovim").focus();
    tile("Vim / Neovim").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(tile("Plain").getAttribute("aria-checked")).toBe("true"));
    expect(document.activeElement).toBe(tile("Plain"));

    esc();
    await vi.waitFor(() => expect(later).toHaveBeenCalledTimes(1));
    [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Skip for now"))!.click();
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
    await vi.waitFor(() => expect(tile("Plain")).toBeDefined());
    // the tile that matches settings.json has the focus, not "Finish setup"
    expect(document.activeElement).toBe(tile("Vim / Neovim"));

    tile("Vim / Neovim").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(document.querySelector(".setup")).not.toBeNull();
    // the page can be finished again after the failure
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>(".setup-finish")!.disabled).toBe(false));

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
    await vi.waitFor(() => expect(tile("Plain")).toBeDefined());
    root.render(createElement("div"));
    await vi.waitFor(() => expect(document.querySelector(".setup")).toBeNull());
    expect(restoreFocus).toHaveBeenCalled();
  } finally {
    done();
  }
});

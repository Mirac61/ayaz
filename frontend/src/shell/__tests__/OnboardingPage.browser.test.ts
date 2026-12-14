import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
import { loadSettings, restoreThemeOverride, setThemeOverride, themeOverride } from "../../core/settings";
import { OnboardingPage } from "../OnboardingPage";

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

test("the page offers six themes, shortcuts, vim and editor rows, and Finish passes every answer", async () => {
  const finish = vi.fn(async () => {});
  const { root, done } = mount();
  const bg = windowBg();
  try {
    root.render(createElement(OnboardingPage, { finish, later() {}, restoreFocus() {} }));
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
    const vim = () => document.querySelector<HTMLElement>('[role="switch"][aria-label="Vim mode"]')!;
    expect(vim().getAttribute("aria-checked")).toBe("true");
    // VS Code turns Vim off once, as someone coming from VS Code expects ...
    radio("VS Code").click();
    await vi.waitFor(() => expect(vim().getAttribute("aria-checked")).toBe("false"));
    // the agent row names the palette then: the VS Code preset has no chord for the agent
    expect(document.body.textContent).toContain("command palette");
    // ... and the switch stays free: on again, and a second VS Code pick leaves it alone
    vim().click();
    radio("Ayaz").click();
    radio("VS Code").click();
    await vi.waitFor(() => expect(radio("VS Code").getAttribute("aria-checked")).toBe("true"));
    expect(vim().getAttribute("aria-checked")).toBe("true");
    document.querySelector<HTMLElement>('[role="switch"][aria-label="Format on save"]')!.click();
    document.querySelector<HTMLButtonElement>('[aria-label="Larger"]')!.click();
    // the page grows with the font size at once
    const zoom = () => parseFloat(document.querySelector<HTMLElement>(".setup-sheet")!.style.zoom);
    await vi.waitFor(() => expect(zoom()).toBeCloseTo(14 / 13));

    button("Finish setup").click();
    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: "kanagawa",
        preset: "vscode",
        vim: true,
        formatOnSave: true,
        fontSize: 14,
      }),
      // what the page opened with, so only the changed fields are written
      expect.objectContaining({ theme: "frostnacht", preset: "default", fontSize: 13 }),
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
    root.render(createElement(OnboardingPage, { finish, later, restoreFocus() {} }));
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
      createElement(OnboardingPage, {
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
    root.render(createElement(OnboardingPage, { finish: async () => {}, later() {}, restoreFocus }));
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    root.render(createElement("div"));
    await vi.waitFor(() => expect(document.querySelector(".setup")).toBeNull());
    expect(restoreFocus).toHaveBeenCalled();
  } finally {
    done();
  }
});

test("with the theme following the system the page leaves the theme to Settings", async () => {
  loadSettings('{ "themeFollowsSystem": true }');
  const { root, done } = mount();
  try {
    root.render(createElement(OnboardingPage, { finish: async () => {}, later() {}, restoreFocus() {} }));
    await vi.waitFor(() => expect(radio("VS Code")).toBeDefined());
    expect(document.querySelector(".setup-themes")).toBeNull();
    expect(document.querySelector(".setup-label")!.textContent).toContain("follows the system");
  } finally {
    done();
    loadSettings("{}");
  }
});

test("Up and Down move a whole row in the theme grid", async () => {
  const { root, done } = mount();
  try {
    root.render(createElement(OnboardingPage, { finish: async () => {}, later() {}, restoreFocus() {} }));
    await vi.waitFor(() => expect(radio("Frostnacht")).toBeDefined());
    radio("Frostnacht").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(radio("Tokyo Night").getAttribute("aria-checked")).toBe("true"));
  } finally {
    done();
  }
});

test("after Finish the saved theme stays, even over a theme picked before the page opened", async () => {
  setThemeOverride("graphite");
  const { root, done } = mount();
  try {
    root.render(createElement(OnboardingPage, { finish: async () => {}, later() {}, restoreFocus() {} }));
    await vi.waitFor(() => expect(radio("Kanagawa")).toBeDefined());
    radio("Kanagawa").click();
    // what a real Finish leaves behind: settings.json answered and naming the theme
    loadSettings('{ "onboarded": true, "theme": "kanagawa" }');
    root.render(createElement("div"));
    await vi.waitFor(() => expect(document.querySelector(".setup")).toBeNull());
    expect(themeOverride()).toBe("");
  } finally {
    done();
    restoreThemeOverride("");
    loadSettings("{}");
  }
});

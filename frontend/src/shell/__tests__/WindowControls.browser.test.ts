import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => {
  let maximised = false;
  let onChange: ((m: boolean) => void) | null = null;
  const off = vi.fn();
  return {
    get maximised() {
      return maximised;
    },
    set maximised(v: boolean) {
      maximised = v;
    },
    resetListener() {
      onChange = null;
    },
    emit(m: boolean) {
      onChange?.(m);
    },
    off,
    minimiseWindow: vi.fn(async () => {}),
    toggleMaximiseWindow: vi.fn(async () => {}),
    isMaximisedWindow: vi.fn(async () => maximised),
    requestCloseWindow: vi.fn(async () => {}),
    onWindowMaximised: vi.fn((fn: (m: boolean) => void) => {
      onChange = fn;
      return off;
    }),
  };
});

vi.mock("../../core/backend", () => ({
  backend: {
    minimiseWindow: state.minimiseWindow,
    toggleMaximiseWindow: state.toggleMaximiseWindow,
    isMaximisedWindow: state.isMaximisedWindow,
    requestCloseWindow: state.requestCloseWindow,
    onWindowMaximised: state.onWindowMaximised,
  },
}));

vi.mock("../../core/keymap", () => ({
  isMac: false,
}));

vi.mock("../../core/nativeBridge", () => ({
  isRemoteMode: () => false,
}));

import { WindowControls } from "../WindowControls";

const mount = () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  return {
    host,
    root,
    done: () => {
      root.unmount();
      host.remove();
    },
  };
};

beforeEach(() => {
  state.maximised = false;
  state.resetListener();
  state.off.mockClear();
  state.minimiseWindow.mockClear();
  state.toggleMaximiseWindow.mockClear();
  state.isMaximisedWindow.mockClear();
  state.requestCloseWindow.mockClear();
  state.onWindowMaximised.mockClear();
});

test("renders keyboard-focusable buttons and invokes backend window actions", async () => {
  const { host, root, done } = mount();
  try {
    root.render(createElement(WindowControls));
    await vi.waitFor(() => expect(host.querySelectorAll("button.win-btn").length).toBe(3));
    const [minBtn, maxBtn, closeBtn] = [...host.querySelectorAll<HTMLButtonElement>("button.win-btn")];
    for (const btn of [minBtn, maxBtn, closeBtn]) {
      expect(btn.tabIndex).toBeGreaterThanOrEqual(0);
    }
    expect(maxBtn.getAttribute("aria-label")).toBe("Maximize");

    minBtn.click();
    maxBtn.click();
    closeBtn.click();
    expect(state.minimiseWindow).toHaveBeenCalledTimes(1);
    expect(state.toggleMaximiseWindow).toHaveBeenCalledTimes(1);
    expect(state.requestCloseWindow).toHaveBeenCalledTimes(1);
  } finally {
    done();
  }
});

test("re-queries isMaximisedWindow on window events instead of trusting event payload", async () => {
  state.maximised = false;
  const { host, root, done } = mount();
  try {
    root.render(createElement(WindowControls));
    await vi.waitFor(() => expect(state.isMaximisedWindow).toHaveBeenCalledTimes(1));
    const maxBtn = () => host.querySelectorAll<HTMLButtonElement>("button.win-btn")[1];
    expect(maxBtn().getAttribute("aria-label")).toBe("Maximize");

    // Simulate a cross-window maximise event while this window is still unmaximised.
    state.emit(true);
    await vi.waitFor(() => expect(state.isMaximisedWindow).toHaveBeenCalledTimes(2));
    expect(maxBtn().getAttribute("aria-label")).toBe("Maximize");

    // Now this window itself is maximised.
    state.maximised = true;
    state.emit(true);
    await vi.waitFor(() => expect(maxBtn().getAttribute("aria-label")).toBe("Restore"));
  } finally {
    done();
  }
});

test("disposes event subscription and resize listener on unmount", async () => {
  const { host, root, done } = mount();
  let unmounted = false;
  try {
    root.render(createElement(WindowControls));
    await vi.waitFor(() => expect(host.querySelectorAll("button.win-btn").length).toBe(3));
    const beforeUnmount = state.isMaximisedWindow.mock.calls.length;

    done();
    unmounted = true;
    expect(state.off).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("resize"));
    expect(state.isMaximisedWindow).toHaveBeenCalledTimes(beforeUnmount);
  } finally {
    if (!unmounted) {
      done();
    }
  }
});

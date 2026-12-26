import { beforeEach, describe, expect, test, vi } from "vitest";

const toggleMaximiseWindow = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("../../core/backend", () => ({
  backend: {
    minimiseWindow: vi.fn(() => Promise.resolve()),
    toggleMaximiseWindow,
    isMaximisedWindow: vi.fn(() => Promise.resolve(false)),
    requestCloseWindow: vi.fn(() => Promise.resolve()),
    onWindowMaximised: vi.fn(() => () => {}),
  },
}));

vi.mock("../../core/keymap", () => ({
  isMac: false,
}));

vi.mock("../../core/nativeBridge", () => ({
  isRemoteMode: () => false,
}));

import { onTitlebarDoubleClick, showWindowControls } from "../WindowControls";

describe("WindowControls helpers", () => {
  beforeEach(() => {
    toggleMaximiseWindow.mockClear();
  });

  test("showWindowControls only enables controls on non-macOS local windows", () => {
    expect(showWindowControls(false, false)).toBe(true);
    expect(showWindowControls(true, false)).toBe(false);
    expect(showWindowControls(false, true)).toBe(false);
    expect(showWindowControls(true, true)).toBe(false);
  });

  test("onTitlebarDoubleClick toggles maximise on empty titlebar and ignores controls", () => {
    const empty = { closest: () => null } as unknown as Element;
    onTitlebarDoubleClick({ target: empty } as unknown as React.MouseEvent<HTMLElement>);
    expect(toggleMaximiseWindow).toHaveBeenCalledTimes(1);

    const hasToken = (token: string) => ({
      closest: (sel: string) =>
        sel
          .split(",")
          .map((s) => s.trim())
          .includes(token)
          ? {}
          : null,
    });
    for (const token of ["button", "a", "[role='button']"]) {
      onTitlebarDoubleClick({ target: hasToken(token) } as unknown as React.MouseEvent<HTMLElement>);
      expect(toggleMaximiseWindow).toHaveBeenCalledTimes(1);
    }
  });
});

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";

const copy = vi.hoisted(() => vi.fn(async (_text: string) => {}));
const openURL = vi.hoisted(() => vi.fn(async (_url: string) => {}));

vi.mock("../../core/backend", () => ({
  backend: {
    copy,
    openURL,
    onLspStatus: () => () => {},
  },
}));

import { copilot } from "../../editor/copilot";
import { CopilotDialog, startCopilotSignIn } from "../CopilotDialog";

const mounted: { root: Root; host: HTMLElement }[] = [];

afterEach(() => {
  for (const m of mounted.splice(0)) {
    m.root.unmount();
    m.host.remove();
  }
  copilot.reset();
  copy.mockReset();
  openURL.mockReset();
  vi.restoreAllMocks();
});

function mountDialog(onFail?: (m: string) => void) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(CopilotDialog, { onFail }));
  mounted.push({ root, host });
  return host;
}

test("displays the device code, copies it, opens GitHub on click, hides on Escape, and closes automatically on sign-in", async () => {
  let finishSignIn!: () => void;
  vi.spyOn(copilot, "signIn").mockImplementation(async (_w, _r, show) => {
    // Set the internal code/url through a real sign-in state transition
    (copilot as unknown as { set(i: { state: "signed-out"; code: string }): void }).set({
      state: "signed-out",
      code: "4CA0-45F6",
    });
    show("4CA0-45F6", "https://github.com/login/device");
    await new Promise<void>((r) => (finishSignIn = r));
  });

  const host = mountDialog();
  const say = vi.fn();
  const fail = vi.fn();
  const run = startCopilotSignIn("w", "/proj", { say, fail });

  const codeEl = await vi.waitFor(() => {
    const el = host.querySelector('[aria-label="Device code"]');
    expect(el).not.toBeNull();
    return el!;
  });
  expect(codeEl.textContent).toBe("4CA0-45F6");
  await vi.waitFor(() => expect(copy).toHaveBeenCalledWith("4CA0-45F6"));
  expect(openURL).not.toHaveBeenCalled();

  const openBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes("Copy & Open GitHub"),
  )!;
  openBtn.click();
  await vi.waitFor(() => expect(openURL).toHaveBeenCalledWith("https://github.com/login/device"));

  // Escape hides the dialog without aborting the flow
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(host.querySelector('[role="dialog"]')).toBeNull());

  // Re-opening shows the same active code, and completing sign-in closes the dialog automatically
  copilot.openDialog();
  await vi.waitFor(() => expect(host.querySelector('[role="dialog"]')).not.toBeNull());
  finishSignIn();
  await run;
  await vi.waitFor(() => expect(host.querySelector('[role="dialog"]')).toBeNull());
  expect(say).toHaveBeenCalledWith("Copilot: signed in");
  expect(fail).not.toHaveBeenCalled();
});

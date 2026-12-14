import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../shell.css";
import { WelcomePage } from "../WelcomePage";

// While PeekPreview covers an empty pane, WelcomePage must be hidden so it cannot shine through glass or take clicks.
test("WelcomePage hides while covered by a peek preview and returns when uncovered", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const props = {
    name: "demo",
    root: "/tmp/demo",
    branch: "main",
    changes: 0,
    files: ["LICENSE"],
    keys: () => undefined,
    run() {},
    switchTo() {},
  };

  try {
    root.render(createElement(WelcomePage, { ...props, covered: false }));
    await vi.waitFor(() => expect(host.querySelector(".pane-empty")).not.toBeNull());
    const el = host.querySelector<HTMLElement>(".pane-empty")!;
    expect(getComputedStyle(el).display).toBe("flex");
    expect(el.getAttribute("aria-hidden")).toBeNull();

    root.render(createElement(WelcomePage, { ...props, covered: true }));
    await vi.waitFor(() => expect(el.classList.contains("covered")).toBe(true));
    expect(getComputedStyle(el).display).toBe("none");
    expect(el.getAttribute("aria-hidden")).toBe("true");

    root.render(createElement(WelcomePage, { ...props, covered: false }));
    await vi.waitFor(() => expect(el.classList.contains("covered")).toBe(false));
    expect(getComputedStyle(el).display).toBe("flex");
    expect(el.getAttribute("aria-hidden")).toBeNull();

    // Empty .peek-preview (during 80ms debounce or binary files) stays display:none so it never blanks out WelcomePage/Pane.
    const peek = host.appendChild(Object.assign(document.createElement("div"), { className: "peek-preview" }));
    expect(getComputedStyle(peek).display).toBe("none");
    peek.appendChild(Object.assign(document.createElement("div"), { className: "cm-editor" }));
    expect(getComputedStyle(peek).display).toBe("block");
  } finally {
    root.unmount();
    host.remove();
  }
});

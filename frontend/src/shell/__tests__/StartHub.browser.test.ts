import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../shell.css";
import { ContextMenu } from "../../ui/ui";
import { StartHub } from "../StartHub";

// While PeekPreview covers an empty pane, StartHub must be hidden so it cannot shine through glass or take clicks.
test("StartHub hides while covered by a peek preview and returns when uncovered", async () => {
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
    root.render(createElement(StartHub, { ...props, covered: false }));
    await vi.waitFor(() => expect(host.querySelector(".pane-empty")).not.toBeNull());
    const el = host.querySelector<HTMLElement>(".pane-empty")!;
    expect(getComputedStyle(el).display).toBe("flex");
    expect(el.getAttribute("aria-hidden")).toBeNull();

    root.render(createElement(StartHub, { ...props, covered: true }));
    await vi.waitFor(() => expect(el.classList.contains("covered")).toBe(true));
    expect(getComputedStyle(el).display).toBe("none");
    expect(el.getAttribute("aria-hidden")).toBe("true");

    root.render(createElement(StartHub, { ...props, covered: false }));
    await vi.waitFor(() => expect(el.classList.contains("covered")).toBe(false));
    expect(getComputedStyle(el).display).toBe("flex");
    expect(el.getAttribute("aria-hidden")).toBeNull();

    // Empty .peek-preview (during 80ms debounce or binary files) stays display:none so it never blanks out StartHub/Pane.
    const peek = host.appendChild(Object.assign(document.createElement("div"), { className: "peek-preview" }));
    expect(getComputedStyle(peek).display).toBe("none");
    peek.appendChild(Object.assign(document.createElement("div"), { className: "cm-editor" }));
    expect(getComputedStyle(peek).display).toBe("block");
  } finally {
    root.unmount();
    host.remove();
  }
});

// The first-start keys question: two answers and a way to put it off; absent, there is no card.
test("StartHub asks which keys to use only while there is a question", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const choose = vi.fn();
  const later = vi.fn();
  const props = {
    name: "demo",
    root: "/tmp/demo",
    branch: "main",
    changes: 0,
    files: [],
    keys: () => undefined,
    run() {},
    switchTo() {},
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;

  try {
    root.render(createElement(StartHub, props));
    await vi.waitFor(() => expect(host.querySelector(".hub")).not.toBeNull());
    expect(host.querySelector(".hub-ask")).toBeNull();

    root.render(createElement(StartHub, { ...props, keysQuestion: { choose, later } }));
    await vi.waitFor(() => expect(host.querySelector(".hub-ask")).not.toBeNull());
    button("Standard keys").click();
    expect(choose).toHaveBeenLastCalledWith(false);
    button("Vim keys").click();
    expect(choose).toHaveBeenLastCalledWith(true);

    button("Later").click();
    expect(later).toHaveBeenCalledTimes(1);
    // Esc works from anywhere on the page, but not where a field or an editor owns it
    const esc = (target: Element, init: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
    esc(document.body);
    expect(later).toHaveBeenCalledTimes(2);
    const field = host.appendChild(document.createElement("input"));
    esc(field);
    esc(host.appendChild(Object.assign(document.createElement("div"), { className: "cm-editor" })));
    esc(button("Later"), { isComposing: true });
    esc(host.appendChild(Object.assign(document.createElement("div"), { role: "dialog" })));
    host.lastElementChild!.remove();

    // a context menu opened from the tree closes with the same Esc, and only it
    const menuHost = document.body.appendChild(document.createElement("div"));
    const menuRoot = createRoot(menuHost);
    menuRoot.render(createElement(ContextMenu, { at: { x: 20, y: 20 }, items: [{ label: "Open", run() {} }], onClose() {} }));
    await vi.waitFor(() => expect(document.querySelector(".ui-menu")).not.toBeNull());
    esc(document.body);
    expect(later).toHaveBeenCalledTimes(2);
    menuRoot.unmount();
    menuHost.remove();
    expect(later).toHaveBeenCalledTimes(2);
    expect(choose).toHaveBeenCalledTimes(2);

    // a closed popup that stays mounted (the scratch terminal) does not hold Esc back
    const gone = host.appendChild(Object.assign(document.createElement("div"), { hidden: true }));
    gone.append(Object.assign(document.createElement("div"), { role: "dialog", textContent: "closed" }));
    esc(document.body);
    expect(later).toHaveBeenCalledTimes(3);
    gone.remove();

    // covered by a peek preview: no Esc
    root.render(createElement(StartHub, { ...props, covered: true, keysQuestion: { choose, later } }));
    await vi.waitFor(() => expect(host.querySelector(".covered")).not.toBeNull());
    esc(document.body);
    expect(later).toHaveBeenCalledTimes(3);
  } finally {
    root.unmount();
    host.remove();
  }
});

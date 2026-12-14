import { userEvent } from "vitest/browser";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { notify, type ToastKind } from "../../core/notifications";
import { Notifications, TOAST_FADE_MS } from "../Notifications";
import "../../theme/tokens.css";
import "../notifications.css";

let cleanup: (() => void) | null = null;
afterEach(async () => {
  notify.clear();
  await userEvent.unhover(document.body).catch(() => {});
  cleanup?.();
  cleanup = null;
});

function mountNotifications() {
  const host = document.body.appendChild(document.createElement("div"));
  const sink = document.body.appendChild(document.createElement("button"));
  sink.textContent = "Outside";
  sink.style.cssText = "position:fixed;bottom:10px;left:10px";
  const root = createRoot(host);
  root.render(createElement(Notifications));
  cleanup = () => {
    root.unmount();
    host.remove();
    sink.remove();
  };
  return { host, sink };
}

describe("Toast kind × ARIA role × fade-out matrix", () => {
  test.each([
    { kind: "success" as ToastKind, expectedRole: "status" },
    { kind: "info" as ToastKind, expectedRole: "status" },
    { kind: "warning" as ToastKind, expectedRole: "alert" },
    { kind: "error" as ToastKind, expectedRole: "alert" },
  ])("kind=$kind renders role=$expectedRole, action styling, and fades out smoothly", async ({ kind, expectedRole }) => {
    const { host, sink } = mountNotifications();
    await userEvent.hover(sink);
    await vi.waitFor(() => expect(host.querySelector('[role="region"][aria-label="Notifications"]')).not.toBeNull());

    const ran = vi.fn();
    const id = notify.add({ text: `Notice ${kind}`, kind, duration: 110, action: { label: "Act", run: ran } });
    await vi.waitFor(() => expect(host.querySelector(`[data-toast-id="${id}"]`)).not.toBeNull());

    const toast = host.querySelector<HTMLElement>(`[data-toast-id="${id}"]`)!;
    expect(toast.classList.contains(`toast-${kind}`)).toBe(true);
    expect(toast.getAttribute("role")).toBe(expectedRole);

    // Wait for timer expiry -> enters toast-closing before unmounting
    await vi.waitFor(() => expect(toast.classList.contains("toast-closing")).toBe(true), { timeout: 500 });
    await vi.waitFor(() => expect(host.querySelector(`[data-toast-id="${id}"]`)).toBeNull(), {
      timeout: TOAST_FADE_MS + 300,
    });
  });
});

describe("Toast hover × focus pause/resume matrix", () => {
  test("hover + focus -> blur while still hovered stays paused until pointer leaves", async () => {
    const { host, sink } = mountNotifications();
    sink.focus();
    const id = notify.info("Hover-focus matrix", 450);
    await vi.waitFor(() => expect(host.querySelector(`[data-toast-id="${id}"]`)).not.toBeNull());

    const toast = host.querySelector<HTMLElement>(`[data-toast-id="${id}"]`)!;
    const closeBtn = toast.querySelector<HTMLButtonElement>(".toast-close")!;

    await userEvent.hover(toast);
    closeBtn.focus();
    // Move keyboard focus outside while pointer REMAINS hovered over the toast!
    sink.focus();
    await new Promise((r) => setTimeout(r, 400));
    expect(notify.toasts.some((t) => t.id === id)).toBe(true);

    // Moving pointer away now resumes auto-dismiss.
    await userEvent.hover(sink);
    await vi.waitFor(() => expect(notify.toasts.some((t) => t.id === id)).toBe(false), { timeout: 900 });
  });

  test("hover + focus -> mouseleave while still focused stays paused until blur", async () => {
    const { host, sink } = mountNotifications();
    const id = notify.info("Focus-hover matrix", 450);
    await vi.waitFor(() => expect(host.querySelector(`[data-toast-id="${id}"]`)).not.toBeNull());

    const toast = host.querySelector<HTMLElement>(`[data-toast-id="${id}"]`)!;
    const closeBtn = toast.querySelector<HTMLButtonElement>(".toast-close")!;

    await userEvent.hover(toast);
    closeBtn.focus();
    // Pointer leaves toast, but keyboard focus stays on .toast-close!
    await userEvent.hover(sink);
    expect(document.activeElement).toBe(closeBtn);
    await new Promise((r) => setTimeout(r, 400));
    expect(notify.toasts.some((t) => t.id === id)).toBe(true);

    // Leaving focus resumes dismissal.
    sink.focus();
    await vi.waitFor(() => expect(notify.toasts.some((t) => t.id === id)).toBe(false), { timeout: 900 });
  });

  test("multi-toast stack preserves original focus across sequential dismissals", async () => {
    const { host, sink } = mountNotifications();
    await userEvent.hover(sink);
    sink.focus();

    const id1 = notify.info("First toast", 0);
    const id2 = notify.warn("Second toast", 0);
    await vi.waitFor(() => expect(host.querySelectorAll(".notification-toast").length).toBe(2));

    const close1 = host.querySelector<HTMLButtonElement>(`[data-toast-id="${id1}"] .toast-close`)!;
    const close2 = host.querySelector<HTMLButtonElement>(`[data-toast-id="${id2}"] .toast-close`)!;

    close1.focus();
    close1.click();
    // Focus advances to second toast's close button.
    await vi.waitFor(() => expect(document.activeElement).toBe(close2));

    // Wait until first toast finishes fading out and unmounts from DOM!
    await new Promise((r) => setTimeout(r, TOAST_FADE_MS + 60));
    expect(host.querySelector(`[data-toast-id="${id1}"]`)).toBeNull();

    // Dismissing the remaining toast still restores focus to the original trigger (sink), not body!
    close2.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(sink));
  });
  test("clicking × with the pointer leaves keyboard focus where it was", async () => {
    const { host, sink } = mountNotifications();
    await userEvent.hover(sink);
    sink.focus();
    const id1 = notify.info("First toast", 0);
    const id2 = notify.warn("Second toast", 0);
    await vi.waitFor(() => expect(host.querySelectorAll(".notification-toast").length).toBe(2));
    const close1 = host.querySelector<HTMLButtonElement>(`[data-toast-id="${id1}"] .toast-close`)!;
    const close2 = host.querySelector<HTMLButtonElement>(`[data-toast-id="${id2}"] .toast-close`)!;

    // click() does not focus the button, like a mouse click in WebKit
    close1.click();
    await new Promise((r) => setTimeout(r, TOAST_FADE_MS + 60));
    expect(document.activeElement).toBe(sink);
    expect(document.activeElement).not.toBe(close2);
  });

  test("focused toast action that moves focus elsewhere is not overridden by dismiss focus restore", async () => {
    const { host, sink } = mountNotifications();
    const target = document.createElement("button");
    target.textContent = "dialog target";
    document.body.append(target);
    sink.focus();

    const id = notify.info("Update ready", 0, {
      label: "Open",
      run: () => target.focus(),
    });
    await vi.waitFor(() => expect(host.querySelector(`[data-toast-id="${id}"]`)).not.toBeNull());

    const actionBtn = host.querySelector<HTMLButtonElement>(`[data-toast-id="${id}"] .toast-action`)!;
    actionBtn.focus();
    actionBtn.click();

    await new Promise((r) => setTimeout(r, TOAST_FADE_MS + 60));
    expect(document.activeElement).toBe(target);
  });
});

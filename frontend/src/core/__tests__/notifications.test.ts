import { describe, it, expect, beforeEach, vi } from "vitest";
import { HISTORY_MAX, notify, type ToastKind } from "../notifications";

describe("notify store", () => {
  beforeEach(() => {
    notify.clear();
    vi.useRealTimers();
  });

  it("adds and dismisses toasts", () => {
    let count = 0;
    const unsub = notify.subscribe(() => {
      count++;
    });

    const id = notify.say("File saved");
    expect(notify.toasts.length).toBe(1);
    expect(notify.toasts[0].text).toBe("File saved");
    expect(notify.toasts[0].kind).toBe("success");
    expect(count).toBe(1);

    notify.dismiss(id);
    expect(notify.toasts.length).toBe(0);
    expect(count).toBe(2);

    unsub();
  });

  it("caps toasts at 5 items and cancels timers on evicted toasts", () => {
    vi.useFakeTimers();
    for (let i = 0; i < 8; i++) {
      notify.info(`Message ${i}`, 500);
    }
    expect(notify.toasts.length).toBe(5);
    expect(notify.toasts[0].text).toBe("Message 3");
    expect(notify.toasts[4].text).toBe("Message 7");

    vi.advanceTimersByTime(500);
    expect(notify.toasts.length).toBe(0);
  });

  it("the same message again restarts the toast instead of stacking", () => {
    vi.useFakeTimers();
    const a = notify.fail("Could not save", 1000);
    vi.advanceTimersByTime(800);
    const b = notify.fail("Could not save", 1000);
    expect(b).toBe(a);
    expect(notify.toasts.length).toBe(1);
    vi.advanceTimersByTime(800);
    expect(notify.toasts.length).toBe(1);
    vi.advanceTimersByTime(300);
    expect(notify.toasts.length).toBe(0);
  });

  it("upgrades a duplicate toast to sticky, updates its action, and preserves pause state", () => {
    vi.useFakeTimers();
    let calls = 0;
    const id = notify.fail("Could not save", 1000, { label: "Retry", run: () => void (calls = 1) });
    notify.pause(id);
    // While paused, a duplicate timed message resets remaining time without unpausing under the cursor.
    notify.fail("Could not save", 1000, { label: "Retry", run: () => void (calls = 2) });
    vi.advanceTimersByTime(5000);
    expect(notify.toasts.length).toBe(1);
    notify.toasts[0].action?.run();
    expect(calls).toBe(2);

    // Resuming and then receiving a sticky duplicate keeps it sticky forever.
    notify.resume(id);
    notify.fail("Could not save", 0);
    vi.advanceTimersByTime(10_000);
    expect(notify.toasts.length).toBe(1);
    expect(notify.toasts[0].duration).toBe(0);
  });

  it("replaces keyed config toasts in place and dismisses them by key when fixed", () => {
    const a = notify.fail("settings.json: Unexpected token at 4", 0, undefined, "settings.json");
    const b = notify.fail('settings.json: unknown theme "nope"', 0, undefined, "settings.json");
    expect(b).toBe(a);
    expect(notify.toasts).toHaveLength(1);
    expect(notify.toasts[0].text).toBe('settings.json: unknown theme "nope"');
    notify.dismissKey("settings.json");
    expect(notify.toasts).toHaveLength(0);
  });

  it("sticky toasts are not pushed out by newer ones", () => {
    vi.useFakeTimers();
    notify.fail("Unsaved changes not backed up", 0);
    for (let i = 0; i < 8; i++) {
      notify.info(`Message ${i}`, 500);
    }
    expect(notify.toasts.length).toBe(5);
    expect(notify.toasts[0].text).toBe("Unsaved changes not backed up");
  });

  it("supports error and warning toasts", () => {
    notify.fail("Syntax error", 0);
    notify.warn("Unused variable", 0);

    expect(notify.toasts[0].kind).toBe("error");
    expect(notify.toasts[1].kind).toBe("warning");
  });

  it("attaches interactive action to toast", () => {
    let triggered = false;
    notify.fail("Unsaved changes", 0, {
      label: "Discard & Close",
      run: () => {
        triggered = true;
      },
    });

    expect(notify.toasts.length).toBe(1);
    expect(notify.toasts[0].action?.label).toBe("Discard & Close");
    notify.toasts[0].action?.run();
    expect(triggered).toBe(true);
  });

  it.each([
    { method: "say" as const, expectedKind: "success" as ToastKind, defaultMs: 3200 },
    { method: "info" as const, expectedKind: "info" as ToastKind, defaultMs: 3200 },
    { method: "warn" as const, expectedKind: "warning" as ToastKind, defaultMs: 4500 },
    { method: "fail" as const, expectedKind: "error" as ToastKind, defaultMs: 5500 },
  ])(
    "$method sets kind=$expectedKind and auto-dismisses at $defaultMs ms (unless sticky=0)",
    ({ method, expectedKind, defaultMs }) => {
      vi.useFakeTimers();
      const stickyId = notify[method]("Sticky", 0);
      const timedId = notify[method]("Timed");
      expect(notify.toasts.find((t) => t.id === stickyId)?.kind).toBe(expectedKind);
      expect(notify.toasts.find((t) => t.id === timedId)?.duration).toBe(defaultMs);

      vi.advanceTimersByTime(defaultMs - 1);
      expect(notify.toasts.length).toBe(2);
      vi.advanceTimersByTime(2);
      expect(notify.toasts.map((t) => t.id)).toEqual([stickyId]);
    },
  );

  it("pauses, guards against clock skew, and enforces 400ms minimum resume floor", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const id = notify.info("Temporary notice", 1000);

    // Clock steps backwards: elapsed clamps to 0 instead of inflating remaining time.
    vi.setSystemTime(9_000);
    notify.pause(id);
    notify.resume(id);
    vi.advanceTimersByTime(999);
    expect(notify.toasts.length).toBe(1);
    vi.advanceTimersByTime(2);
    expect(notify.toasts.length).toBe(0);

    // Near-expiry pause keeps at least 400ms on resume.
    const id2 = notify.info("Almost gone", 1000);
    vi.advanceTimersByTime(950);
    notify.pause(id2);
    vi.advanceTimersByTime(5000);
    expect(notify.toasts.length).toBe(1);
    notify.resume(id2);
    vi.advanceTimersByTime(399);
    expect(notify.toasts.length).toBe(1);
    vi.advanceTimersByTime(5);
    expect(notify.toasts.length).toBe(0);
  });
});

describe("message history", () => {
  beforeEach(() => {
    notify.clear();
    notify.clearHistory();
  });

  it("keeps a message after its toast is gone, newest first", () => {
    const id = notify.fail("Build failed");
    notify.say("File saved");
    notify.dismiss(id);
    notify.clear();
    expect(notify.toasts).toHaveLength(0);
    expect(notify.history.map((m) => [m.text, m.kind])).toEqual([
      ["File saved", "success"],
      ["Build failed", "error"],
    ]);
  });

  it("does not repeat a message that updates in place", () => {
    notify.warn("Server missing");
    notify.warn("Server missing");
    expect(notify.history).toHaveLength(1);
  });

  it("stops at HISTORY_MAX", () => {
    for (let i = 0; i < HISTORY_MAX + 5; i++) {
      notify.info(`m${i}`);
    }
    expect(notify.history).toHaveLength(HISTORY_MAX);
    expect(notify.history[0].text).toBe(`m${HISTORY_MAX + 4}`);
  });
});

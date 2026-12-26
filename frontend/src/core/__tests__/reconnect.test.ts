import { describe, expect, it, vi } from "vitest";
import { ReconnectManager } from "../reconnect";

describe("ReconnectManager", () => {
  it("locks writes while reconnecting and unlocks after ping succeeds", async () => {
    vi.useFakeTimers();
    let shouldFail = true;
    const mgr = new ReconnectManager({
      ping: async () => {
        if (shouldFail) {
          throw new Error("offline");
        }
        return "pong";
      },
      initialBackoffMs: 100,
      maxDurationMs: 5000,
    });

    const states: string[] = [];
    mgr.subscribe((s) => states.push(s));
    const reconnected = vi.fn();
    mgr.onReconnect(reconnected);

    expect(mgr.getState()).toBe("connected");
    expect(mgr.isWriteLocked()).toBe(false);

    mgr.notifyDisconnect();
    expect(mgr.getState()).toBe("reconnecting");
    expect(mgr.isWriteLocked()).toBe(true);

    // First attempt at 0ms fails
    await vi.advanceTimersByTimeAsync(10);
    expect(mgr.getState()).toBe("reconnecting");
    expect(mgr.isWriteLocked()).toBe(true);

    // Next attempt succeeds
    shouldFail = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(mgr.getState()).toBe("connected");
    expect(mgr.isWriteLocked()).toBe(false);
    expect(reconnected).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["reconnecting", "connected"]);

    mgr.dispose();
    vi.useRealTimers();
  });

  it("transitions to disconnected after maxDurationMs", async () => {
    vi.useFakeTimers();
    const mgr = new ReconnectManager({
      ping: async () => {
        throw new Error("offline");
      },
      initialBackoffMs: 100,
      maxDurationMs: 250,
    });

    mgr.notifyDisconnect();
    await vi.advanceTimersByTimeAsync(500);

    expect(mgr.getState()).toBe("disconnected");
    expect(mgr.isWriteLocked()).toBe(true);

    mgr.dispose();
    vi.useRealTimers();
  });

  it("invokes onRetry when retryNow is called after disconnect", async () => {
    vi.useFakeTimers();
    let online = false;
    const onRetry = vi.fn(() => {
      online = true;
    });
    const mgr = new ReconnectManager({
      ping: async () => {
        if (!online) {
          throw new Error("offline");
        }
        return "pong";
      },
      onRetry,
      initialBackoffMs: 100,
      maxDurationMs: 200,
    });

    mgr.notifyDisconnect();
    await vi.advanceTimersByTimeAsync(400);
    expect(mgr.getState()).toBe("disconnected");

    mgr.retryNow();
    expect(onRetry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(mgr.getState()).toBe("connected");
    expect(mgr.isWriteLocked()).toBe(false);

    mgr.dispose();
    vi.useRealTimers();
  });
});

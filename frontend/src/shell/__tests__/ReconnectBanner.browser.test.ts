import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";

const { pingMock, closeWindowMock } = vi.hoisted(() => ({
  pingMock: vi.fn<() => Promise<void>>(),
  closeWindowMock: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock("../../../bindings/github.com/Mirac61/ayaz/app", () => ({
  ConfigService: {},
  PingService: { Ping: pingMock },
  UpdateService: {},
  WorkspaceService: { CloseWindow: closeWindowMock },
}));

vi.mock("@wailsio/runtime", () => ({
  Application: {},
  Browser: {},
  Call: {},
  Clipboard: {},
  Events: {},
  Stream: {},
  Window: {},
}));

import { reconnectManager } from "../../core/backend";
import { ReconnectBanner } from "../ReconnectBanner";

let cleanup: (() => void) | null = null;
afterEach(async () => {
  cleanup?.();
  cleanup = null;
  if (reconnectManager.getState() !== "connected") {
    pingMock.mockResolvedValueOnce(undefined);
    reconnectManager.retryNow();
    await vi.waitFor(() => {
      expect(reconnectManager.getState()).toBe("connected");
    });
  }
  pingMock.mockReset();
  closeWindowMock.mockClear();
});

describe("ReconnectBanner", () => {
  test("shows reconnecting and disconnected states with retry and close actions", async () => {
    let resolvePing!: () => void;
    let rejectPing!: (err: Error) => void;
    pingMock.mockImplementation(
      () =>
        new Promise<void>((res, rej) => {
          resolvePing = res;
          rejectPing = rej;
        }),
    );

    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    root.render(createElement(ReconnectBanner, { host: "vm" }));
    cleanup = () => {
      root.unmount();
      host.remove();
    };

    expect(host.querySelector(".reconnect-banner")).toBeNull();

    reconnectManager.notifyDisconnect();
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Reconnecting to vm…");
      expect(pingMock).toHaveBeenCalledTimes(1);
    });

    (reconnectManager as unknown as { deadline: number }).deadline = Date.now() - 1;
    rejectPing(new Error("offline"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Disconnected from vm");
    });

    const buttons = host.querySelectorAll("button");
    expect(buttons).toHaveLength(2);

    buttons[0].click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Reconnecting to vm…");
      expect(pingMock).toHaveBeenCalledTimes(2);
    });

    resolvePing();
    await vi.waitFor(() => {
      expect(host.querySelector(".reconnect-banner")).toBeNull();
    });

    reconnectManager.notifyDisconnect();
    await vi.waitFor(() => {
      expect(pingMock).toHaveBeenCalledTimes(3);
    });
    (reconnectManager as unknown as { deadline: number }).deadline = Date.now() - 1;
    rejectPing(new Error("offline"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Disconnected from vm");
    });
    host.querySelectorAll("button")[1].click();
    expect(closeWindowMock).toHaveBeenCalledTimes(1);
  });
});

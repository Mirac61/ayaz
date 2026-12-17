import { describe, expect, it, vi } from "vitest";
import { createPtyStream } from "../ptyReconnect";
import type { ConnectionState } from "../../core/reconnect";

function makeMockSocket() {
  return {
    readyState: 1,
    onopen: null as (() => void) | null,
    onmessage: null as ((ev: MessageEvent) => void) | null,
    onclose: null as (() => void) | null,
    send: vi.fn(),
    close: vi.fn(),
  } as unknown as WebSocket;
}

describe("createPtyStream", () => {
  it("reattaches to the same ptyId after reconnect without calling onExit", () => {
    const sockets: WebSocket[] = [];
    let state: ConnectionState = "connected";
    let reconnectCb: (() => void) | undefined;

    const onOpen = vi.fn();
    const onExit = vi.fn();

    const ctrl = createPtyStream({
      ptyId: "pty-fixed-1",
      stream: () => {
        const s = makeMockSocket();
        sockets.push(s);
        return s;
      },
      reconnectManager: {
        getState: () => state,
        onReconnect: (fn) => {
          reconnectCb = fn;
          return () => {
            reconnectCb = undefined;
          };
        },
      },
      onOpen,
      onMessage: vi.fn(),
      onExit,
    });

    sockets[0].onopen?.(new Event("open"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith(sockets[0], "pty-fixed-1");

    // Simulate tunnel drop
    state = "reconnecting";
    sockets[0].onclose?.({} as CloseEvent);
    expect(onExit).not.toHaveBeenCalled();

    // Simulate reconnect
    state = "connected";
    reconnectCb?.();
    expect(sockets).toHaveLength(2);
    sockets[1].onopen?.(new Event("open"));
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(sockets[1], "pty-fixed-1");
    expect(onExit).not.toHaveBeenCalled();

    ctrl.dispose();
  });
});

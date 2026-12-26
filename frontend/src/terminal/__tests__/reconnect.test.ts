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

  it("ignores send() during onOpen until the config frame has been sent", () => {
    const sockets: WebSocket[] = [];
    let ctrl!: ReturnType<typeof createPtyStream>;
    const sentDuringOpen: unknown[] = [];

    ctrl = createPtyStream({
      ptyId: "pty-order-1",
      stream: () => {
        const s = makeMockSocket();
        sockets.push(s);
        return s;
      },
      reconnectManager: {
        getState: () => "connected",
        onReconnect: () => () => {},
      },
      onOpen: (sock) => {
        ctrl.send(new Uint8Array([1, 2]));
        sentDuringOpen.push(...(sock.send as ReturnType<typeof vi.fn>).mock.calls);
        sock.send(JSON.stringify({ cols: 80, rows: 24 }));
      },
      onMessage: vi.fn(),
      onExit: vi.fn(),
    });

    sockets[0].onopen?.(new Event("open"));
    expect(sentDuringOpen).toHaveLength(0);
    expect(sockets[0].send).toHaveBeenCalledTimes(1);
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ cols: 80, rows: 24 }));

    ctrl.send(new Uint8Array([0, 65]));
    expect(sockets[0].send).toHaveBeenCalledTimes(2);
    ctrl.dispose();
  });

  it("sends minimal config and frameClose on reconnect when disposed while disconnected", () => {
    const sockets: WebSocket[] = [];
    let onReconnectCb: (() => void) | undefined;
    const onOpen = vi.fn();

    const ctrl = createPtyStream({
      ptyId: "pty-close-1",
      ws: "ws-1",
      stream: () => {
        const s = makeMockSocket();
        sockets.push(s);
        return s;
      },
      reconnectManager: {
        getState: () => "reconnecting",
        onReconnect: (fn) => {
          onReconnectCb = fn;
          return () => {
            onReconnectCb = undefined;
          };
        },
      },
      onOpen,
      onMessage: vi.fn(),
      onExit: vi.fn(),
    });

    ctrl.dispose();
    expect(onReconnectCb).toBeDefined();

    onReconnectCb?.();
    expect(sockets).toHaveLength(2);
    sockets[1].onopen?.(new Event("open"));
    expect(onOpen).not.toHaveBeenCalled();
    expect(sockets[1].send).toHaveBeenNthCalledWith(1, JSON.stringify({ cols: 1, rows: 1, ws: "ws-1", ptyId: "pty-close-1" }));
    expect(sockets[1].send).toHaveBeenNthCalledWith(2, new Uint8Array([2]));
    expect(sockets[1].close).toHaveBeenCalledTimes(1);
  });
});

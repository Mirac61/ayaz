import type { ReconnectManager } from "../core/reconnect";

export interface PtyStreamController {
  ptyId: string;
  send(data: ArrayBuffer | Uint8Array): void;
  isLive(): boolean;
  dispose(): void;
}

export interface PtyStreamOptions {
  stream: (name: string) => WebSocket;
  reconnectManager: Pick<ReconnectManager, "getState" | "onReconnect">;
  ptyId?: string;
  ws?: string;
  onOpen: (ws: WebSocket, ptyId: string) => void;
  onMessage: (ev: MessageEvent) => void;
  onExit: () => void;
}

export function createPtyStream(opts: PtyStreamOptions): PtyStreamController {
  const ptyId = opts.ptyId ?? globalThis.crypto?.randomUUID?.() ?? `pty-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let ws = opts.stream("pty");
  let started = false;
  let disposed = false;
  let unsubReconnect: (() => void) | undefined;

  const wire = (sock: WebSocket) => {
    ws = sock;
    started = false;
    sock.onopen = () => {
      if (disposed) {
        // Closed while disconnected: reattach with minimal config and send frameClose (2) so Go ends the persistent PTY.
        if (ptyId && sock.readyState === WebSocket.OPEN) {
          sock.send(JSON.stringify({ cols: 1, rows: 1, ws: opts.ws ?? "", ptyId }));
          sock.send(new Uint8Array([2]));
        }
        sock.close();
        return;
      }
      opts.onOpen(sock, ptyId);
      started = true;
    };
    sock.onmessage = opts.onMessage;
    sock.onclose = () => {
      started = false;
      if (disposed) {
        return;
      }
      if (ptyId && opts.reconnectManager.getState() !== "connected") {
        unsubReconnect?.();
        unsubReconnect = opts.reconnectManager.onReconnect(() => {
          unsubReconnect?.();
          unsubReconnect = undefined;
          wire(opts.stream("pty"));
        });
        return;
      }
      opts.onExit();
    };
  };

  wire(ws);

  return {
    ptyId,
    send(data) {
      if (started && ws.readyState === WebSocket.OPEN) {
        ws.send(data as BufferSource);
      }
    },
    isLive() {
      return started && ws.readyState === WebSocket.OPEN;
    },
    dispose() {
      disposed = true;
      if (started && ws.readyState === WebSocket.OPEN) {
        unsubReconnect?.();
        unsubReconnect = undefined;
        ws.close();
        return;
      }
      // If we are disconnected, keep listening for reconnect so we can send frameClose to the persistent PTY.
      if (ptyId && opts.reconnectManager.getState() !== "connected") {
        unsubReconnect?.();
        unsubReconnect = opts.reconnectManager.onReconnect(() => {
          unsubReconnect?.();
          unsubReconnect = undefined;
          wire(opts.stream("pty"));
        });
        return;
      }
      unsubReconnect?.();
      unsubReconnect = undefined;
      ws.close();
    },
  };
}

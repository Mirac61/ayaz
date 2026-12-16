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
  onOpen: (ws: WebSocket, ptyId: string) => void;
  onMessage: (ev: MessageEvent) => void;
  onExit: () => void;
}

export function createPtyStream(opts: PtyStreamOptions): PtyStreamController {
  const ptyId = opts.ptyId ?? (globalThis.crypto?.randomUUID?.() ?? `pty-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  let ws = opts.stream("pty");
  let started = false;
  let disposed = false;
  let unsubReconnect: (() => void) | undefined;

  const wire = (sock: WebSocket) => {
    ws = sock;
    started = false;
    sock.onopen = () => {
      if (disposed) {
        return;
      }
      started = true;
      opts.onOpen(sock, ptyId);
    };
    sock.onmessage = opts.onMessage;
    sock.onclose = () => {
      started = false;
      if (disposed) {
        return;
      }
      if (opts.reconnectManager.getState() !== "connected") {
        unsubReconnect?.();
        unsubReconnect = opts.reconnectManager.onReconnect(() => {
          unsubReconnect?.();
          unsubReconnect = undefined;
          if (!disposed) {
            wire(opts.stream("pty"));
          }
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
      unsubReconnect?.();
      unsubReconnect = undefined;
      ws.close();
    },
  };
}

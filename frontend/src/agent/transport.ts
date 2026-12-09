import { backend } from "../core/backend";

// Same shape as the debug Transport, declared here so agent/ does not depend on debug/.
export interface Transport {
  send(json: string): void;
  onMessage(fn: (json: string) => void): void;
  onClose(fn: () => void): void;
  close(): void;
}

// The "acp" stream: the first frame says which command runs in which workspace's root and how it signs in, then every frame is one
// JSON-RPC message (Go adds and strips the newline framing, internal/acp). Messages sent before the stream is open wait.
export function agentStream(ws: string, command: string, auth = "auto"): Transport {
  const sock = backend.stream("acp");
  sock.binaryType = "arraybuffer";
  const enc = new TextEncoder(),
    dec = new TextDecoder();
  const queue: string[] = [];
  let open = false;
  let onMessage: (json: string) => void = () => {};
  let onClose: () => void = () => {};
  sock.onopen = () => {
    open = true;
    sock.send(enc.encode(JSON.stringify({ ws, command, auth })));
    for (const m of queue.splice(0)) {
      sock.send(enc.encode(m));
    }
  };
  sock.onmessage = (ev) => onMessage(typeof ev.data === "string" ? ev.data : dec.decode(ev.data as ArrayBuffer));
  sock.onclose = () => onClose();
  return {
    send: (json) => (open ? sock.send(enc.encode(json)) : void queue.push(json)),
    onMessage: (fn) => {
      onMessage = fn;
    },
    onClose: (fn) => {
      onClose = fn;
    },
    close: () => sock.close(),
  };
}

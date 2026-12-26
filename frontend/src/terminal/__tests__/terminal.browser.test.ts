import { expect, test, vi } from "vitest";

// A socket that is already OPEN but hasn't run onopen yet: the moment a pane resize can slip in.
const sock = {
  readyState: 1,
  binaryType: "",
  sent: [] as unknown[],
  send(d: unknown) {
    this.sent.push(d);
  },
  close() {},
} as {
  readyState: number;
  binaryType: string;
  sent: unknown[];
  send(d: unknown): void;
  close(): void;
  onopen?: () => void;
};
// set to make the next terminal fail while it opens
const broken = vi.hoisted(() => ({ stream: false }));
vi.mock("../../core/backend", () => ({
  backend: {
    stream: () => {
      if (broken.stream) {
        throw new Error("no stream");
      }
      return sock;
    },
    openURL: () => {},
  },
  reconnectManager: {
    getState: () => "connected",
    onReconnect: () => () => {},
  },
}));
const { openTerminal } = await import("../terminal");

// M38: Go reads the config as the first frame; a resize or a key before it ended the shell at once.
test("nothing goes to the shell before the config frame", async () => {
  const el = document.createElement("div");
  el.style.cssText = "width:400px;height:200px";
  document.body.append(el);
  const h = openTerminal(el, { renderer: "dom" });
  // "send line to terminal" can be faster than xterm and the shell: it waits
  h.input("early");
  // xterm loads behind openTerminal
  const term = await vi.waitFor(() => h.term);
  term.resize(50, 10);
  h.input("x");
  // typed at the keyboard, the focus is there before the stream is
  term.input("key");
  expect(sock.sent).toHaveLength(0);
  sock.onopen?.();
  await h.ready;
  expect(typeof sock.sent[0]).toBe("string");
  expect(JSON.parse(sock.sent[0] as string)).toMatchObject({ cols: expect.any(Number), rows: expect.any(Number) });
  // frame byte 0 is input
  const typed = await vi.waitFor(() => {
    const frames = (sock.sent.slice(1) as Uint8Array[]).filter((f) => f[0] === 0);
    expect(frames).toHaveLength(3);
    return frames.map((f) => new TextDecoder().decode(f.subarray(1)));
  });
  expect(typed).toEqual(["key", "early", "x"]);
  h.dispose();
  el.remove();
});

// A hidden terminal gives its WebGL canvas back and gets it again, with its text intact.
test("gpu(false) drops the WebGL canvas, gpu(true) brings it back", async () => {
  const el = document.createElement("div");
  el.style.cssText = "width:400px;height:200px";
  document.body.append(el);
  const h = openTerminal(el, { renderer: "webgl" });
  // xterm loads behind openTerminal
  await vi.waitFor(() => h.term);
  const canvases = () => el.querySelectorAll(".xterm-screen canvas").length;
  const withGl = canvases();
  await new Promise<void>((r) => h.term.write("hello", r));
  h.gpu(false);
  expect(withGl).toBeGreaterThan(0);
  expect(canvases()).toBe(0);
  h.gpu(true);
  // twice is no second context
  h.gpu(true);
  expect(canvases()).toBe(withGl);
  expect(h.term.buffer.active.getLine(0)?.translateToString(true)).toBe("hello");
  h.dispose();
  el.remove();
});

test("closed before xterm loaded: ready rejects, later calls do nothing", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const h = openTerminal(el, { renderer: "dom" });
  h.focus();
  h.input("x");
  h.dispose();
  await expect(h.ready).rejects.toThrow("closed before");
  expect(el.childElementCount).toBe(0);
  el.remove();
});

test("a terminal that fails to open ends like an exited shell", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const onExit = vi.fn();
  broken.stream = true;
  const h = openTerminal(el, { renderer: "dom", onExit });
  await expect(h.ready).rejects.toThrow("no stream");
  broken.stream = false;
  expect(onExit).toHaveBeenCalledOnce();
  h.dispose();
  el.remove();
});

test.each([
  ["nothing moved", () => {}, true],
  ["focus went to another field", (other: HTMLElement) => other.focus(), false],
  // a click into what already had the focus moves nothing, but says where the user is
  ["a click elsewhere", (other: HTMLElement) => other.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), false],
])("focus asked for before xterm loaded: %s", async (_name, meanwhile, takes) => {
  const el = document.createElement("div");
  el.style.cssText = "width:400px;height:200px";
  const other = document.createElement("input");
  document.body.append(el, other);
  const h = openTerminal(el, { renderer: "dom" });
  h.focus();
  meanwhile(other);
  await vi.waitFor(() => h.term);
  await new Promise((r) => setTimeout(r));
  expect(el.contains(document.activeElement)).toBe(takes);
  h.dispose();
  el.remove();
  other.remove();
});

test("a disposed terminal ignores late focus, gpu and font calls", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const h = openTerminal(el, { renderer: "webgl" });
  await vi.waitFor(() => h.term);
  h.dispose();
  expect(() => {
    h.focus();
    h.gpu(true);
    h.gpu(false);
    h.setFont();
  }).not.toThrow();
  el.remove();
});

// a debug adapter's environment travels in the config frame, not in the command line
test("env goes to the shell in the config frame", async () => {
  sock.sent.length = 0;
  const el = document.createElement("div");
  el.style.cssText = "width:400px;height:200px";
  document.body.append(el);
  const h = openTerminal(el, { renderer: "dom", cmd: "prog", env: { A: "1", B: null } });
  await vi.waitFor(() => h.term);
  sock.onopen?.();
  await h.ready;
  expect(JSON.parse(sock.sent[0] as string)).toMatchObject({ cmd: "prog", env: { A: "1", B: null } });
  h.dispose();
  el.remove();
});

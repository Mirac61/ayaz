import { afterEach, describe, expect, test, vi } from "vitest";

const { openDialogMock, pingMock, revealMock, invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  openDialogMock: vi.fn(async () => ({ root: "/should/not/be/called" })),
  pingMock: vi.fn(async () => "pong"),
  revealMock: vi.fn(async () => {}),
}));

vi.mock("../../../bindings/github.com/Mirac61/ayaz/app", () => ({
  ConfigService: {},
  PingService: { Ping: pingMock },
  UpdateService: {},
  WorkspaceService: {
    OpenDialog: openDialogMock,
    Reveal: revealMock,
  },
}));

vi.mock("@wailsio/runtime", () => ({
  Application: {},
  Browser: {},
  Call: {},
  Clipboard: {},
  Events: {},
  Stream: {},
  System: { invoke: invokeMock },
  Window: {},
}));

import { backend, reconnectManager } from "../backend";

describe("backend remote mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    openDialogMock.mockClear();
    pingMock.mockClear();
    revealMock.mockClear();
    vi.restoreAllMocks();
  });

  test("openFolderDialog does not call native OpenDialog in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
    const res = await backend.openFolderDialog();
    expect(res).toBeNull();
    expect(openDialogMock).not.toHaveBeenCalled();
  });

  test("openFolderDialog calls native OpenDialog when not in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "" } });
    const res = await backend.openFolderDialog();
    expect(res).toEqual({ root: "/should/not/be/called" });
    expect(openDialogMock).toHaveBeenCalledTimes(1);
  });

  test("a remote window closes through the local app: DOM event in, raw message out", async () => {
    const win = Object.assign(new EventTarget(), { location: { search: "?remote=1&host=vm&folder=/proj" } });
    vi.stubGlobal("window", win);
    const asked = vi.fn();
    const off = backend.onCloseRequest("ws", asked);
    win.dispatchEvent(new Event("ayaz:close-request"));
    off();
    win.dispatchEvent(new Event("ayaz:close-request"));
    expect(asked).toHaveBeenCalledTimes(1);
    await backend.closeWindow();
    expect(invokeMock).toHaveBeenCalledWith("ayaz:close-window");
  });

  test("stream ignores clean or client-initiated closes and notifies on abnormal close", () => {
    const notifySpy = vi.spyOn(reconnectManager, "notifyDisconnect").mockImplementation(() => {});

    class FakeWebSocket {
      binaryType = "blob";
      private listeners = new Map<string, ((ev: CloseEvent) => void)[]>();
      addEventListener(type: string, fn: (ev: CloseEvent) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      close() {}
      emitClose(code: number, wasClean: boolean) {
        for (const fn of this.listeners.get("close") ?? []) {
          fn({ code, wasClean } as CloseEvent);
        }
      }
    }

    vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
    vi.stubGlobal("location", { protocol: "http:", host: "127.0.0.1:41234" });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const s1 = backend.stream("search") as unknown as FakeWebSocket;
    s1.emitClose(1000, true);
    s1.emitClose(1005, true);
    expect(notifySpy).not.toHaveBeenCalled();

    const s2 = backend.stream("search") as unknown as FakeWebSocket;
    s2.close();
    s2.emitClose(1006, false);
    expect(notifySpy).not.toHaveBeenCalled();

    const s3 = backend.stream("pty") as unknown as FakeWebSocket;
    s3.emitClose(1006, false);
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });

  test("files.reveal does not call native Reveal in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
    await backend.files("ws-1").reveal("src/main.ts");
    expect(revealMock).not.toHaveBeenCalled();
  });

  test("files.reveal calls native Reveal when not in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "" } });
    await backend.files("ws-1").reveal("src/main.ts");
    expect(revealMock).toHaveBeenCalledWith("ws-1", "src/main.ts");
  });
});

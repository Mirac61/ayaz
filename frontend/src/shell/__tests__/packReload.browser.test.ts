import { afterEach, expect, test, vi } from "vitest";
import { backend, type Files } from "../../core/backend";
import { onPacksChanged, setLanguagePacks } from "../../lang/packs";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";
import { Editors } from "../editors";

afterEach(() => {
  setLanguagePacks([]);
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test("installing and removing a pack acts on an open file: server and test markers, without a restart", async () => {
  const sockets: { readyState: number; send: () => void; close: ReturnType<typeof vi.fn>; onclose?: () => void }[] = [];
  const stream = vi.spyOn(backend, "stream").mockImplementation(() => {
    // like a real socket, the end is reported later
    const sock: (typeof sockets)[number] = {
      readyState: WebSocket.CONNECTING,
      send: () => {},
      close: vi.fn(() => void setTimeout(() => sock.onclose?.(), 0)),
    };
    sockets.push(sock);
    return sock as unknown as WebSocket;
  });
  vi.spyOn(backend, "onLspStatus").mockReturnValue(() => {});
  const files = {
    list: async () => [],
    readText: async () => ({ content: "def test_a():\n    pass\n", mtime: 1000 }),
    gitHead: async () => ({ content: "", tracked: false }),
    gitIndex: async () => ({ content: "", staged: false }),
    gitBlame: async () => null,
  } as unknown as Files;
  const el = document.body.appendChild(document.createElement("div"));
  const ed = new Editors(files, "/ws", "w", () => {});
  const off = onPacksChanged((changed) => ed.languagesChanged(changed));
  // past the first reconnect backoff of 1 s
  const settled = () => new Promise((r) => setTimeout(r, 1300));
  ed.attach(1, el);
  await ed.openAt("test_a.py", 1, 1);
  const markers = () => !!el.querySelector(".cm-testgutter");
  expect(markers()).toBe(false);
  expect(stream).not.toHaveBeenCalled();

  setLanguagePacks([PYTHON_PACK]);
  expect(markers()).toBe(true);
  expect(stream).toHaveBeenCalledTimes(1);

  setLanguagePacks([]);
  expect(markers()).toBe(false);
  expect(sockets[0]!.close).toHaveBeenCalled();

  await settled();
  expect(stream).toHaveBeenCalledTimes(1);

  // the server starts afresh, not from the closed client
  setLanguagePacks([PYTHON_PACK]);
  expect(stream).toHaveBeenCalledTimes(2);

  // the server dies, the pack is updated while the reconnect still waits
  sockets[1]!.onclose?.();
  // an update restarts it once, the old client stays dead
  setLanguagePacks([{ ...PYTHON_PACK, serverCommand: "other --stdio" }]);
  await settled();
  expect(stream).toHaveBeenCalledTimes(3);
  off();
  ed.detach(1, true);
});

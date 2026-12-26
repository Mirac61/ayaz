import { afterEach, expect, test, vi } from "vitest";
import { backend } from "../../../core/backend";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { folderCommands } from "../folder";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  let picker: PickerSource | null = null;
  const switched: (string | null)[] = [];
  const failed: string[] = [];
  const c = {
    ws: { id: "ws-1", root: "/proj", name: "proj" },
    setPicker: (p: PickerSource | null) => void (picker = p),
    fail: (m: string) => void failed.push(m),
  } as unknown as Ctx;
  const cmds = folderCommands(c, {
    switchProject: (root) => void switched.push(root),
  });
  return {
    cmds,
    picker: () => picker!,
    switched,
    failed,
  };
}

test("folder.switch includes Open folder item and shortcut in remote mode", async () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const s = setup();
  s.cmds.find((c) => c.id === "folder.switch")!.run();

  expect(s.picker().key).toBeDefined();
  const emptyItems = await s.picker().query("", () => {});
  expect(emptyItems.some((it) => it.label === "Open folder…")).toBe(true);
});

test("folder.switch includes Open folder dialog item and shortcut in local mode", async () => {
  vi.stubGlobal("window", { location: { search: "" } });
  const s = setup();
  s.cmds.find((c) => c.id === "folder.switch")!.run();

  expect(s.picker().key).toBeDefined();
  const emptyItems = await s.picker().query("", () => {});
  expect(emptyItems.some((it) => it.label === "Open folder…")).toBe(true);
});

test("folder.open opens the remote folder picker in remote mode and the dialog in local mode", () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const remote = setup();
  remote.cmds.find((c) => c.id === "folder.open")!.run();
  expect(remote.switched).toEqual([]);
  expect(remote.failed).toEqual([]);
  expect(remote.picker().title).toBe("Open remote folder (vm)");

  vi.stubGlobal("window", { location: { search: "" } });
  const local = setup();
  local.cmds.find((c) => c.id === "folder.open")!.run();
  expect(local.switched).toEqual([null]);
  expect(local.failed).toEqual([]);
});

test("openRemotePicker ignores stale subDirs responses", async () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const resolvers = new Map<string, (v: string[]) => void>();
  const origSubDirs = backend.subDirs;
  const origHomeDir = backend.homeDir;
  backend.homeDir = async () => "/home/user";
  backend.subDirs = (dir: string) =>
    new Promise<string[]>((resolve) => {
      resolvers.set(dir, resolve);
    });
  try {
    const s = setup();
    s.cmds.find((c) => c.id === "folder.open")!.run();
    const p1 = s.picker().query("/slow/", () => {});
    // Let p1 finish ensureHome() and call subDirs("/slow") first.
    while (!resolvers.has("/slow")) {
      await Promise.resolve();
    }
    const p2 = s.picker().query("/fast/", () => {});
    while (!resolvers.has("/fast")) {
      await Promise.resolve();
    }

    resolvers.get("/fast")!(["/fast/new-dir"]);
    const res2 = await p2;
    expect(res2.some((it) => it.label === "new-dir")).toBe(true);

    // Now the older slow response resolves; it must not overwrite the newer cache.
    resolvers.get("/slow")!(["/slow/old-dir"]);
    await p1;

    const after = await s.picker().query("/fast/", () => {});
    expect(after.some((it) => it.label === "new-dir")).toBe(true);
    expect(after.some((it) => it.label === "old-dir")).toBe(false);
  } finally {
    backend.subDirs = origSubDirs;
    backend.homeDir = origHomeDir;
  }
});

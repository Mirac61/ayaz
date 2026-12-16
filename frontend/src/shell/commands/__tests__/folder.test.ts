import { afterEach, expect, test, vi } from "vitest";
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

test("folder.switch hides Open folder dialog item and shortcut in remote mode", async () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const s = setup();
  s.cmds.find((c) => c.id === "folder.switch")!.run();

  expect(s.picker().key).toBeUndefined();
  const emptyItems = await s.picker().query("", () => {});
  expect(emptyItems.some((it) => it.label === "Open folder…")).toBe(false);

  const filteredItems = await s.picker().query("foo", () => {});
  expect(filteredItems.some((it) => it.label === "Open folder…")).toBe(false);
});

test("folder.switch includes Open folder dialog item and shortcut in local mode", async () => {
  vi.stubGlobal("window", { location: { search: "" } });
  const s = setup();
  s.cmds.find((c) => c.id === "folder.switch")!.run();

  expect(s.picker().key).toBeDefined();
  const emptyItems = await s.picker().query("", () => {});
  expect(emptyItems.some((it) => it.label === "Open folder…")).toBe(true);
});

test("folder.open shows a toast in remote mode and opens the dialog in local mode", () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const remote = setup();
  remote.cmds.find((c) => c.id === "folder.open")!.run();
  expect(remote.switched).toEqual([]);
  expect(remote.failed).toEqual(["Not available in remote mode"]);

  vi.stubGlobal("window", { location: { search: "" } });
  const local = setup();
  local.cmds.find((c) => c.id === "folder.open")!.run();
  expect(local.switched).toEqual([null]);
  expect(local.failed).toEqual([]);
});

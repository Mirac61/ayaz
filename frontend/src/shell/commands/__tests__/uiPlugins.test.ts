import { afterEach, expect, test, vi } from "vitest";
import { backend } from "../../../core/backend";
import { Commands } from "../../../core/commands";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { uiPluginCommands } from "../uiPlugins";

afterEach(() => void vi.restoreAllMocks());

test("allow asks with the rights first, stop takes consent back, no catalogue is needed", async () => {
  const p = { id: "a", name: "A", version: "1", hash: "h", permissions: ["editor:read"], styles: true, allowed: false };
  const list = vi.spyOn(backend, "uiPlugins").mockResolvedValue([p as never]);
  const allow = vi.spyOn(backend, "allowUIPlugin").mockResolvedValue();
  const catalogue = vi.spyOn(backend, "uiCatalog").mockRejectedValue(new Error("offline"));
  let picker: PickerSource | null = null;
  const fail = vi.fn();
  const commands = new Commands();
  for (const cmd of uiPluginCommands({ fail, setPicker: (s: PickerSource) => (picker = s) } as unknown as Ctx)) {
    commands.register(cmd);
  }
  const open = () => picker as unknown as PickerSource;
  const first = async () => (await open().query("", "" as never))[0];

  await commands.run("plugins.ui");
  open().pick(await first(), 0 as never);
  expect(open().title).toBe("Allow to read the open file, restyle the app? Plugin A 1");
  open().pick(await first(), 0 as never);
  expect(allow).toHaveBeenCalledWith("a", "h");

  list.mockResolvedValue([{ ...p, allowed: true } as never]);
  await commands.run("plugins.ui");
  open().pick(await first(), 0 as never);
  expect(allow).toHaveBeenLastCalledWith("a", "");
  expect(catalogue).not.toHaveBeenCalled();

  await commands.run("plugins.ui.install");
  await open().query("a", "" as never);
  await open().query("ab", "" as never);
  expect(catalogue).toHaveBeenCalledTimes(1);
  expect(fail).toHaveBeenCalledWith("offline");

  fail.mockClear();
  list.mockRejectedValueOnce(new Error("corrupt ui-allowed.json"));
  await commands.run("plugins.ui");
  expect(await open().query("", "" as never)).toEqual([]);
  expect(fail).toHaveBeenCalledWith("corrupt ui-allowed.json");
});

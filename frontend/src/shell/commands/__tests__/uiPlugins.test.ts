import { afterEach, expect, test, vi } from "vitest";
import { backend } from "../../../core/backend";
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
  const [manage, install] = uiPluginCommands({ fail, setPicker: (s: PickerSource) => (picker = s) } as unknown as Ctx);
  const open = () => picker as unknown as PickerSource;
  const first = async () => (await open().query("", "" as never))[0];

  void manage.run();
  open().pick(await first(), 0 as never);
  expect(open().title).toBe("Allow to read the open file, restyle the app? Plugin A 1");
  open().pick(await first(), 0 as never);
  expect(allow).toHaveBeenCalledWith("a", "h");

  list.mockResolvedValue([{ ...p, allowed: true } as never]);
  void manage.run();
  open().pick(await first(), 0 as never);
  expect(allow).toHaveBeenLastCalledWith("a", "");
  expect(catalogue).not.toHaveBeenCalled();

  void install.run();
  await open().query("a", "" as never);
  await open().query("ab", "" as never);
  expect(catalogue).toHaveBeenCalledTimes(1);
  expect(fail).toHaveBeenCalledWith("offline");
});

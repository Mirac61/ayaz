import { afterEach, expect, test, vi } from "vitest";
import { backend } from "../../../core/backend";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { containerCommands } from "../container";

afterEach(() => void vi.restoreAllMocks());

test("an unknown configuration is shown and only its first row starts it; a trusted one starts at once", async () => {
  vi.spyOn(backend, "containerConfigs").mockResolvedValue([".devcontainer.json"]);
  const plan = { hash: "h", lines: ['initializeCommand: "x"'], trusted: false };
  const inspect = vi.spyOn(backend, "containerInspect").mockResolvedValue(plan);
  const open = vi.spyOn(backend, "containerOpen").mockResolvedValue([]);
  vi.spyOn(backend, "onContainerOutput").mockReturnValue(() => {});
  let picker: PickerSource | null = null;
  const [start] = containerCommands({
    ws: { id: "w" },
    fail: vi.fn(),
    setPicker: (s: PickerSource) => (picker = s),
  } as unknown as Ctx);

  await start.run();
  const shown = () => picker as unknown as PickerSource;
  const rows = await shown().query("", "" as never);
  expect(rows.map((r) => r.label)).toContain('initializeCommand: "x"');
  shown().pick(rows[1], 0 as never);
  expect(open).not.toHaveBeenCalled();
  shown().pick(rows[0], 0 as never);
  expect(open).toHaveBeenCalledWith("w", ".devcontainer.json", "h", false);

  inspect.mockResolvedValue({ ...plan, trusted: true });
  await start.run();
  expect(open).toHaveBeenCalledTimes(2);
});

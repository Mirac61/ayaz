import { expect, test, vi } from "vitest";
import type { Item, PickerSource } from "../Picker";
import { agentCommands } from "./agent";
import type { Ctx } from "./context";

test("two earlier conversations with one title: the picked row opens", async () => {
  const saved = ["new", "old"].map((id) => ({ id, title: "same", at: 1, entries: [] }));
  const open = vi.fn();
  let source!: PickerSource;
  const c = {
    agent: { history: () => saved, open },
    agentPanel: { show: () => {} },
    setPicker: (s: PickerSource) => void (source = s),
  } as unknown as Ctx;
  agentCommands(c)
    .find((x) => x.id === "agent.history")!
    .run();
  const items: Item[] = await source.query("", () => {});
  source.pick(items[1], 1);
  expect(open).toHaveBeenCalledWith(saved[1]);
});

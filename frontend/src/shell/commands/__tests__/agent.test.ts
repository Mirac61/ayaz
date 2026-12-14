import { expect, test, vi } from "vitest";
import type { Item, PickerSource } from "../../Picker";
import { agentCommands } from "../agent";
import type { Ctx } from "../context";

test("a file that could not be restored is not called an intervening edit", () => {
  const failed: string[] = [];
  const c = {
    agent: { changed: ["a.ts"], undo: () => ["a.ts"] },
    fail: (t: string) => void failed.push(t),
    say: () => {},
  } as unknown as Ctx;
  agentCommands(c)
    .find((x) => x.id === "agent.reject")!
    .run();
  expect(failed).toEqual(["Could not restore, left as is: a.ts (undo there block by block, or keep)"]);
});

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

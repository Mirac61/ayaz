import { beforeEach, expect, test } from "vitest";
import { notify } from "../../../core/notifications";
import type { PickerSource } from "../../Picker";
import { ago, appCommands, type AppOps } from "../app";
import type { Ctx } from "../context";

beforeEach(() => {
  notify.clear();
  notify.clearHistory();
});

test("app.messages lists faded messages, newest first, and filters them", async () => {
  const pickers: PickerSource[] = [];
  const c = { setPicker: (p: PickerSource | null) => p && pickers.push(p) } as unknown as Ctx;
  const cmd = appCommands(c, {} as AppOps).find((x) => x.id === "app.messages")!;
  notify.fail("LSP gopls crashed");
  notify.say("main.go written");
  notify.clear();
  void cmd.run();
  const all = await pickers[0].query("", () => {});
  expect(all.map((i) => i.label)).toEqual(["main.go written", "LSP gopls crashed"]);
  const some = await pickers[0].query("GOPLS", () => {});
  expect(some.map((i) => i.label)).toEqual(["LSP gopls crashed"]);
});

test("ago says how long ago", () => {
  expect(ago(5_000)).toBe("just now");
  expect(ago(3 * 60_000)).toBe("3 min ago");
  expect(ago(2 * 3_600_000)).toBe("2 h ago");
});

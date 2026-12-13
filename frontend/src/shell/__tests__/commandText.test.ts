import { expect, test } from "vitest";
import { commandKeys, mainKey, paletteKey, prettyKeys, splitTitle } from "../commandText";

test("a title splits into its name and the keys in the parentheses", () => {
  expect(splitTitle("Agent: ask (<Space>I, :Agent)")).toEqual({ name: "Agent: ask", typed: ["<Space>I", ":Agent"] });
  expect(splitTitle("Open (beside this)")).toEqual({ name: "Open (beside this)", typed: [] });
});

test("chords read like menu shortcuts, Vim sequences key by key", () => {
  expect(prettyKeys("<D-S-p>", true)).toBe("⇧⌘P");
  expect(prettyKeys("<C-s>", false)).toBe("Ctrl+S");
  expect(prettyKeys("<Space>ff", true)).toBe("␣ f f");
});

test("a command lists each way to run it once", () => {
  expect(commandKeys("Save file (:w)", ["<D-s>"], true)).toEqual(["⌘S", ":w"]);
  expect(commandKeys("Agent: ask (<Space>I)", ["<Space>I"], true)).toEqual(["␣ I"]);
});

test("a key a keymap removed or moved does not come back from the title", () => {
  expect(commandKeys("Line history (<Space>gR)", [], true, ["<Space>gR"])).toEqual([]);
  expect(commandKeys("Line history (<Space>gR)", ["<Space>gL"], true, ["<Space>gR"])).toEqual(["␣ g L"]);
  // Ex lines are not keymap-controlled and stay.
  expect(commandKeys("Save file (:w)", [], true, ["<Space>s"])).toEqual([":w"]);
});

test("a command palette row passes the defaults as controlled", () => {
  const defaults = [{ command: "git.lineHistory", keys: "<Space>gR" }];
  expect(paletteKey("Line history (<Space>gR)", "git.lineHistory", [], defaults, true, true)).toBeUndefined();
  const moved = [{ command: "git.lineHistory", keys: "<Space>gL" }];
  expect(paletteKey("Line history (<Space>gR)", "git.lineHistory", moved, defaults, true, true)).toBe("␣ g L");
});

test("a palette row shows the binding that fits the editing mode", () => {
  expect(mainKey(["⌘P", "␣ f f"], true)).toBe("␣ f f");
  expect(mainKey(["␣ f f", "⌘P"], false)).toBe("⌘P");
  expect(mainKey(["⌘,"], true)).toBe("⌘,");
  expect(mainKey([], true)).toBeUndefined();
});

test("with Vim off a ⌘K sequence counts as a shortcut", () => {
  expect(mainKey(["␣ g p", "⌘K g p"], false)).toBe("⌘K g p");
  expect(mainKey(["⌃W h", "⌃H"], false)).toBe("⌃H");
});

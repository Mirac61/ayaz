import { afterEach, expect, test, vi } from "vitest";
import { revealLabel } from "../../core/keymap";
import { fileTabMenuItems } from "../Workbench";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("fileTabMenuItems disables the reveal item in remote mode", () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const remoteItems = fileTabMenuItems({ closeOthers: () => {}, copyPath: () => {}, reveal: () => {} });
  const remoteReveal = remoteItems.find((it) => it.label === revealLabel());
  expect(remoteReveal?.disabled).toBe(true);

  vi.stubGlobal("window", { location: { search: "" } });
  const localItems = fileTabMenuItems({ closeOthers: () => {}, copyPath: () => {}, reveal: () => {} });
  const localReveal = localItems.find((it) => it.label === revealLabel());
  expect(localReveal?.disabled).toBe(false);
});

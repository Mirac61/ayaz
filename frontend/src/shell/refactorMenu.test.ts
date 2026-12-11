import { expect, test } from "vitest";
import { refactorMenu } from "./refactorMenu";

test("with a language server the refactorings come first, then the formatter", () => {
  const menu = refactorMenu(true, () => {}, true);
  expect(menu.map((m) => m.label)).toEqual([
    "Rename symbol…",
    "Extract…",
    "Inline…",
    "Rewrite…",
    "All code actions…",
    "-",
    "Format document",
  ]);
  // The hints read like everywhere else in the app (KeyBinding: Space as its symbol, one gap per key).
  expect(menu.map((m) => m.hint)).toEqual(["␣ c r", "␣ c e", undefined, undefined, "␣ c a", undefined, "␣ c f"]);
});

test("without a server only the formatter is left", () => {
  expect(refactorMenu(false, () => {}, true).map((m) => m.label)).toEqual(["Format document"]);
});

test("the entries run the same commands as the keymap, including the code action kind", () => {
  const calls: string[] = [];
  const run = (id: string, arg?: string) => void calls.push(arg ? `${id} ${arg}` : id);
  for (const it of refactorMenu(true, run, true)) {
    it.run?.();
  }
  expect(calls).toEqual([
    "lsp.rename",
    "lsp.codeAction refactor.extract",
    "lsp.codeAction refactor.inline",
    "lsp.codeAction refactor.rewrite",
    "lsp.codeAction",
    "lsp.format",
  ]);
});

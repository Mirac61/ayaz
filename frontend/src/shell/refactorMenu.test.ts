import { expect, test } from "vitest";
import { refactorMenu } from "./refactorMenu";

test("with a language server the menu groups the refactorings above the formatter", () => {
  expect(refactorMenu(true, () => {}).map((m) => m.label)).toEqual([
    "Refactor",
    "Rename symbol…",
    "Extract…",
    "Inline…",
    "Rewrite…",
    "All code actions…",
    "-",
    "Format document",
  ]);
});

test("without a server only the formatter is left", () => {
  expect(refactorMenu(false, () => {}).map((m) => m.label)).toEqual(["Format document"]);
});

test("the entries run the same commands as the keymap, including the code action kind", () => {
  const calls: string[] = [];
  const run = (id: string, arg?: string) => void calls.push(arg ? `${id} ${arg}` : id);
  for (const it of refactorMenu(true, run)) {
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

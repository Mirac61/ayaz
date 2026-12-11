import { expect, test } from "vitest";
import { refactorMenu } from "./refactorMenu";

const item = (label: string, menu = refactorMenu(true, () => {})) => menu.find((m) => m.label === label)!;

test("with a language server the menu has the refactor submenu and the formatter", () => {
  const menu = refactorMenu(true, () => {});
  expect(menu.map((m) => m.label)).toEqual(["Refactor", "Format document"]);
  expect(item("Refactor", menu).submenu?.map((m) => m.label)).toEqual([
    "Rename symbol…",
    "Extract…",
    "Inline…",
    "Rewrite…",
    "-",
    "All code actions…",
  ]);
});

test("without a server only the formatter is left", () => {
  expect(refactorMenu(false, () => {}).map((m) => m.label)).toEqual(["Format document"]);
});

test("the entries run the same commands as the keymap, including the code action kind", () => {
  const calls: string[] = [];
  const run = (id: string, arg?: string) => void calls.push(arg ? `${id} ${arg}` : id);
  const menu = refactorMenu(true, run);
  for (const it of item("Refactor", menu).submenu ?? []) {
    it.run?.();
  }
  menu.find((m) => m.label === "Format document")!.run?.();
  expect(calls).toEqual([
    "lsp.rename",
    "lsp.codeAction refactor.extract",
    "lsp.codeAction refactor.inline",
    "lsp.codeAction refactor.rewrite",
    "lsp.codeAction",
    "lsp.format",
  ]);
});

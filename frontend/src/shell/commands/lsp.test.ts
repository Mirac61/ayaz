import { expect, test, vi } from "vitest";
import { codeActions, type CodeAction } from "../../editor/lsp";
import type { PickerSource } from "../Picker";
import type { Ctx } from "./context";
import { lspCommands } from "./lsp";

vi.mock("../../editor/lsp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../editor/lsp")>()),
  codeActions: vi.fn(),
}));

async function runLspFormat(formatImpl: (force: boolean) => Promise<string>) {
  const log: string[] = [];
  const c = {
    ed: { format: (force = false) => formatImpl(force) },
    say: (m: string) => void log.push(`say ${m}`),
    fail: (m: string) => void log.push(`fail ${m}`),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.format")!;
  await cmd.run("");
  return log;
}

test("lsp.format reports success, skipped, none, and errors accurately", async () => {
  let forced = false;
  expect(
    await runLspFormat(async (force) => {
      forced = force;
      return "external";
    }),
  ).toEqual(["say Formatted"]);
  expect(forced).toBe(true);

  expect(await runLspFormat(async () => "skipped")).toEqual(["say Skipped formatting (document changed)"]);
  expect(await runLspFormat(async () => "none")).toEqual(["fail No formatter available for this file"]);
  expect(
    await runLspFormat(async () => {
      throw new Error("formatter not found: clang-format");
    }),
  ).toEqual(["fail formatter not found: clang-format"]);
});

// Code actions come from the server, so the command's own narrowing by kind is what gets tested here.
async function runCodeAction(actions: CodeAction[] | null, kind?: string) {
  vi.mocked(codeActions).mockResolvedValue(actions);
  const log: string[] = [];
  const box: { source: PickerSource | null } = { source: null };
  const c = {
    ws: { id: "ws", root: "/ws" },
    ed: { activeView: () => ({}), current: () => ({ path: "a.ts" }) },
    setPicker: (p: PickerSource | null) => {
      box.source = p;
    },
    say: (m: string) => void log.push(`say ${m}`),
    fail: (m: string) => void log.push(`fail ${m}`),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;
  await cmd.run(kind);
  return { ...box, log };
}

const ALL: CodeAction[] = [
  { title: "Extract function", kind: "refactor.extract.function" },
  { title: "Inline variable", kind: "refactor.inline" },
  { title: "Add missing import", kind: "quickfix" },
];

test("lsp.codeAction narrows to a refactoring kind", async () => {
  const { source } = await runCodeAction(ALL, "refactor.extract");
  expect(source!.title).toBe("Refactorings");
  expect((await source!.query("", () => {})).map((i) => i.label)).toEqual(["Extract function"]);
});

test("lsp.codeAction keeps every action without a kind", async () => {
  const { source } = await runCodeAction(ALL);
  expect(source!.title).toBe("Code actions");
  expect((await source!.query("", () => {})).map((i) => i.label)).toEqual([
    "Extract function",
    "Inline variable",
    "Add missing import",
  ]);
});

test("lsp.codeAction says so when the kind has no action, and when there is no server", async () => {
  const none = await runCodeAction(ALL, "refactor.rewrite");
  expect(none.source).toBeNull();
  expect(none.log).toEqual(["say No refactorings here"]);

  const off = await runCodeAction(null, "refactor.extract");
  expect(off.source).toBeNull();
  expect(off.log).toHaveLength(1);
  expect(off.log[0]).toMatch(/^fail /);
});

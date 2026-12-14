import { expect, test, vi } from "vitest";
import { codeActions, showHover } from "../../../editor/lsp";
import type { Ctx } from "../context";
import { lspCommands } from "../lsp";

vi.mock("../../../editor/lsp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../editor/lsp")>()),
  showHover: vi.fn(),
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

test("lsp.hover reports missing info neutrally", async () => {
  const info = vi.fn();
  const say = vi.fn();
  const fail = vi.fn();
  vi.mocked(showHover).mockResolvedValue(false);
  const c = {
    ws: { id: "w" },
    ed: { activeView: () => ({}), current: () => ({ path: "src/a.go" }) },
    info,
    say,
    fail,
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.hover")!;

  await cmd.run("");

  expect(info).toHaveBeenCalledWith("No hover info here");
  expect(say).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

test("lsp.codeAction reports an empty list as info", async () => {
  const info = vi.fn();
  const say = vi.fn();
  vi.mocked(codeActions).mockResolvedValue([]);
  const c = {
    ws: { id: "w" },
    ed: { activeView: () => ({}), current: () => ({ path: "src/a.go" }) },
    info,
    say,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  expect(info).toHaveBeenCalledWith("No code actions here");
  expect(say).not.toHaveBeenCalled();
});

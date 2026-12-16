import { afterEach, expect, test, vi } from "vitest";

afterEach(() => vi.restoreAllMocks());
import { codeActions, showHover } from "../../../editor/lsp";
import type { Ctx } from "../context";
import { lspCommands } from "../lsp";
import { copilot } from "../../../editor/copilot";
import { backend } from "../../../core/backend";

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

function copilotCmd(id: string) {
  const say = vi.fn();
  const fail = vi.fn();
  const c = { ws: { id: "w", root: "/proj" }, say, fail } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === id)!;
  return { cmd, say, fail };
}

test("copilot.signIn copies the code, opens the sign-in dialog without stealing focus, and closes it on finish", async () => {
  const open = vi.spyOn(backend, "openURL").mockResolvedValue();
  const copy = vi.spyOn(backend, "copy").mockResolvedValue();
  let sawOpenDialog = false;
  const signIn = vi.spyOn(copilot, "signIn").mockImplementation(async (_w, _r, show) => {
    show("ABCD-1234", "https://github.com/login/device");
    sawOpenDialog = copilot.getView().dialogOpen;
    await Promise.resolve();
  });
  const ok = copilotCmd("copilot.signIn");
  await ok.cmd.run("");
  expect(sawOpenDialog).toBe(true);
  expect(copy).toHaveBeenCalledWith("ABCD-1234");
  // GitHub only opens when the user clicks the dialog button, never blindly before seeing the code
  expect(open).not.toHaveBeenCalled();
  expect(ok.say).toHaveBeenCalledWith("Copilot: signed in");
  expect(copilot.getView().dialogOpen).toBe(false);

  signIn.mockRejectedValue(new Error("timed out"));
  const bad = copilotCmd("copilot.signIn");
  await bad.cmd.run("");
  expect(bad.fail).toHaveBeenCalledWith("timed out");
  expect(copilot.getView().dialogOpen).toBe(false);

  signIn.mockRejectedValue(new Error("Copilot sign-in cancelled"));
  const cancelled = copilotCmd("copilot.signIn");
  await cancelled.cmd.run("");
  expect(cancelled.fail).not.toHaveBeenCalled();
});

test("copilot.signIn reports a failed copy without stopping the sign-in", async () => {
  vi.spyOn(backend, "copy").mockRejectedValue(new Error("no clipboard"));
  vi.spyOn(copilot, "signIn").mockImplementation(async (_w, _r, show) => {
    show("ABCD", "https://github.com/login/device");
    await Promise.resolve();
  });
  const { cmd, say, fail } = copilotCmd("copilot.signIn");
  await cmd.run("");
  await vi.waitFor(() => expect(fail).toHaveBeenCalledWith("Copilot: copying the code failed"));
  expect(say).toHaveBeenCalledWith("Copilot: signed in");
});

test("copilot.signIn reopens the dialog when a device code is active, refuses otherwise, and sign out reports", async () => {
  vi.spyOn(copilot, "signingIn", "get").mockReturnValue(true);
  const running = copilotCmd("copilot.signIn");
  await running.cmd.run("");
  expect(running.fail).toHaveBeenCalledWith("Copilot: a sign-in is already running");

  copilot.info = { state: "signed-out", code: "4CA0-45F6" };
  copilot.closeDialog();
  const reopen = copilotCmd("copilot.signIn");
  await reopen.cmd.run("");
  expect(reopen.fail).not.toHaveBeenCalled();
  expect(copilot.getView().dialogOpen).toBe(true);
  copilot.closeDialog();
  copilot.info = { state: "unknown" };

  vi.spyOn(copilot, "signOut").mockResolvedValue();
  const out = copilotCmd("copilot.signOut");
  await out.cmd.run("");
  expect(out.say).toHaveBeenCalledWith("Copilot: signed out");
});

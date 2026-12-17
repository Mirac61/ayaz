import { afterEach, describe, expect, test, vi } from "vitest";

const { openDialogMock, revealMock } = vi.hoisted(() => ({
  openDialogMock: vi.fn(async () => ({ root: "/should/not/be/called" })),
  revealMock: vi.fn(async () => {}),
}));

vi.mock("../../../bindings/github.com/Mirac61/ayaz/app", () => ({
  ConfigService: {},
  PingService: {},
  UpdateService: {},
  WorkspaceService: {
    OpenDialog: openDialogMock,
    Reveal: revealMock,
  },
}));

vi.mock("@wailsio/runtime", () => ({
  Application: {},
  Browser: {},
  Call: {},
  Clipboard: {},
  Events: {},
  Stream: {},
  Window: {},
}));

import { backend } from "../backend";

describe("backend remote mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    openDialogMock.mockClear();
    revealMock.mockClear();
  });

  test("openFolderDialog does not call native OpenDialog in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
    const res = await backend.openFolderDialog();
    expect(res).toBeNull();
    expect(openDialogMock).not.toHaveBeenCalled();
  });

  test("openFolderDialog calls native OpenDialog when not in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "" } });
    const res = await backend.openFolderDialog();
    expect(res).toEqual({ root: "/should/not/be/called" });
    expect(openDialogMock).toHaveBeenCalledTimes(1);
  });

  test("files.reveal does not call native Reveal in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
    await backend.files("ws-1").reveal("src/main.ts");
    expect(revealMock).not.toHaveBeenCalled();
  });

  test("files.reveal calls native Reveal when not in remote mode", async () => {
    vi.stubGlobal("window", { location: { search: "" } });
    await backend.files("ws-1").reveal("src/main.ts");
    expect(revealMock).toHaveBeenCalledWith("ws-1", "src/main.ts");
  });
});

import { afterEach, describe, expect, test, vi } from "vitest";

const { openDialogMock } = vi.hoisted(() => ({
  openDialogMock: vi.fn(async () => ({ root: "/should/not/be/called" })),
}));

vi.mock("../../../bindings/github.com/Mirac61/ayaz/app", () => ({
  ConfigService: {},
  PingService: {},
  UpdateService: {},
  WorkspaceService: {
    OpenDialog: openDialogMock,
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
});

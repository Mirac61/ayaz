import { expect, test } from "vitest";
import { setUserServers, userServerCommand, userServerFor } from "../userServers";

test("setUserServers maps extensions, defaults the language id and can be reset", () => {
  setUserServers({ zls: { command: "zls", extensions: ["zig"] } });
  expect(userServerFor("zig")).toEqual(["zig", "zls"]);
  expect(userServerCommand("zls")).toBe("zls");

  setUserServers({ zls: { command: "zls --log", extensions: ["zig", "zon"], languageId: "zigzag" } });
  expect(userServerFor("zon")).toEqual(["zigzag", "zls"]);
  expect(userServerCommand("zls")).toBe("zls --log");

  setUserServers({});
  expect(userServerFor("zig")).toBeUndefined();
  expect(userServerCommand("zls")).toBeUndefined();
});

test("userServerCommand does not answer for prototype names", () => {
  setUserServers({});
  expect(userServerCommand("toString")).toBeUndefined();
});

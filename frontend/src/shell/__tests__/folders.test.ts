import { expect, test } from "vitest";
import {
  forgetRemoteFolder,
  recentFolders,
  recentRemoteFolders,
  rememberFolder,
  rememberRemoteFolder,
  switchableFolders,
  typedFolder,
} from "../folders";

const recent = (root: string) => ({ root, name: root });

test("hidden folders and worktrees are left out with either separator", () => {
  const all = [
    "C:\\Users\\a\\.gemini\\brain",
    "C:\\Users\\a\\ayaz-agent-worktrees\\t1",
    "C:\\Users\\a\\here",
    "C:\\Users\\a\\demo",
  ].map(recent);
  expect(switchableFolders(all, "C:\\Users\\a\\here").map((f) => f.root)).toEqual(["C:\\Users\\a\\demo"]);
});

test("a typed path may be a drive or a share", () => {
  expect(typedFolder("C:\\projects\\demo\\", [])).toBe("C:\\projects\\demo");
  expect(typedFolder("C:\\", [])).toBe("C:\\");
  expect(typedFolder("d:/x", [])).toBe("d:/x");
  expect(typedFolder("\\\\server\\share", [])).toBe("\\\\server\\share");
  expect(typedFolder("/tmp/y/", [])).toBe("/tmp/y");
  expect(typedFolder("demo", [])).toBeNull();
});

test("stores and lists remote folders separately from local folders", () => {
  const store = new Map<string, string>();
  const orig = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
  try {
    rememberFolder({ root: "/local/proj", name: "proj", branch: "main", files: [] } as never);
    rememberRemoteFolder("vm", "/home/user/remote-proj", "remote-proj");
    expect(recentFolders().map((f) => f.root)).toEqual(["/local/proj"]);
    expect(recentRemoteFolders().map((f) => `${f.host}:${f.root}`)).toEqual(["vm:/home/user/remote-proj"]);
    forgetRemoteFolder("vm", "/home/user/remote-proj");
    expect(recentRemoteFolders()).toEqual([]);
    expect(recentFolders().map((f) => f.root)).toEqual(["/local/proj"]);
  } finally {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: orig });
  }
});

import { expect, test } from "vitest";
import { switchableFolders, typedFolder } from "../folders";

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

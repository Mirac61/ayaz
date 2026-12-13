import { expect, test } from "vitest";
import { runnables } from "../runnables";

test("Makefile targets with their lines, no variables, recipes or repeats", () => {
  const src = "CC := gcc\n.PHONY: all\nall: build test\n\nbuild:\n\t$(CC) x\nbuild:\ntest: build\n";
  expect(runnables("Makefile", src)).toEqual([
    { line: 3, name: "all", cmd: "make -f Makefile all" },
    { line: 5, name: "build", cmd: "make -f Makefile build" },
    { line: 8, name: "test", cmd: "make -f Makefile test" },
  ]);
});

test("Compose services only, not their keys", () => {
  const src = "services:\n  db:\n    image: x\n    ports:\n      - 1\n  backend:\n    build: .\nvolumes:\n  data:\n";
  expect(runnables("sub/docker-compose.yml", src)).toEqual([
    { line: 2, name: "db", cmd: "docker compose -f sub/docker-compose.yml up db" },
    { line: 6, name: "backend", cmd: "docker compose -f sub/docker-compose.yml up backend" },
  ]);
});

test("a comment in column 0 between services does not end the block", () => {
  const src = "services:\n  db:\n    image: x\n# the app\n  backend:\n    build: .\n";
  expect(runnables("compose.yaml", src).map((r) => r.name)).toEqual(["db", "backend"]);
});

test("other files have nothing to run", () => {
  expect(runnables("main.go", "all:\n")).toEqual([]);
});

test("the command names the selected file: Makefile folder, Compose file, paths with spaces quoted", () => {
  expect(runnables("sub dir/Makefile", "all:\n")[0].cmd).toBe("make -C 'sub dir' -f Makefile all");
  expect(runnables("compose.dev.yaml", "services:\n  db:\n")[0].cmd).toBe("docker compose -f compose.dev.yaml up db");
});

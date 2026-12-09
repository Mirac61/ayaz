import { expect, test } from "vitest";
import { runnables } from "./runnables";

test("Makefile targets with their lines, no variables, recipes or repeats", () => {
  const src = "CC := gcc\n.PHONY: all\nall: build test\n\nbuild:\n\t$(CC) x\nbuild:\ntest: build\n";
  expect(runnables("Makefile", src)).toEqual([
    { line: 3, name: "all", cmd: "make all" },
    { line: 5, name: "build", cmd: "make build" },
    { line: 8, name: "test", cmd: "make test" },
  ]);
});

test("Compose services only, not their keys", () => {
  const src = "services:\n  db:\n    image: x\n    ports:\n      - 1\n  backend:\n    build: .\nvolumes:\n  data:\n";
  expect(runnables("sub/docker-compose.yml", src)).toEqual([
    { line: 2, name: "db", cmd: "docker compose up db" },
    { line: 6, name: "backend", cmd: "docker compose up backend" },
  ]);
});

test("a comment in column 0 between services does not end the block", () => {
  const src = "services:\n  db:\n    image: x\n# the app\n  backend:\n    build: .\n";
  expect(runnables("compose.yaml", src).map((r) => r.name)).toEqual(["db", "backend"]);
});

test("other files have nothing to run", () => {
  expect(runnables("main.go", "all:\n")).toEqual([]);
});

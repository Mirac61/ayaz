import { go } from "@codemirror/lang-go";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { expect, test, vi } from "vitest";
import type { Command } from "../../../core/commands";
import type { ProblemBase } from "../../../core/tasks";
import { TestResults } from "../../../core/testResults";
import type { Ctx } from "../context";
import { testCommands } from "../tests";

const SRC = `package p

import "testing"

func TestA(t *testing.T) {
	t.Log("a")
}

func helper() {}
`;

// A workbench with one open file; the cursor sits on the first occurrence of `at`.
// `tree` is the folder listing of the workspace: the go.mod in the root, so the Go commands stay as they are.
function setup(
  path: string,
  at: string,
  tests: Record<string, string> = {},
  tree: Record<string, string[]> = { "": ["go.mod"] },
) {
  const doc = SRC;
  const state = EditorState.create({ doc, extensions: [go()], selection: { anchor: doc.indexOf(at) } });
  const ran: { name: string; cmd: string }[] = [];
  const bases: ({ bare?: string; cwd?: string; mod?: string } | undefined)[] = [];
  const failed: string[] = [];
  let onText: ((text: string, done: boolean) => void) | undefined;
  const sinks: NonNullable<typeof onText>[] = []; // every run's callback, oldest first
  let replay: (() => void) | undefined;
  const c = {
    ed: { activePath: () => path, activeView: () => ({ state }) },
    files: {
      list: async (dir: string) => (tree[dir] ?? []).map((name) => ({ name, dir: name.endsWith("/") })) as never,
      readText: async () => ({ content: "" }),
    },
    task: (t: { name: string; cmd: string }, o?: { onText?: typeof onText; replay?: () => void; problemBase?: ProblemBase }) => {
      ran.push(t);
      bases.push(o?.problemBase);
      replay = o?.replay;
      onText = o?.onText;
      sinks.push(onText!);
    },
    fail: (m: string) => failed.push(m),
  } as unknown as Ctx;
  const results = new TestResults();
  const cmds = new Map(testCommands(c, results, () => tests).map((x: Command) => [x.id, x]));
  return {
    ran,
    bases,
    failed,
    results,
    sinks,
    run: (id: string) => cmds.get(id)!.run(),
    // the run starts after the adapter looked at the project
    settled: (count = 1) => vi.waitFor(() => expect(ran).toHaveLength(count)),
    text: (t: string, done = false) => onText!(t, done),
    // the workbench's <Space>rl
    replay: () => replay!(),
  };
}

test("test.nearest runs the test under the cursor and stores what the terminal prints", async () => {
  const w = setup("internal/p_test.go", 't.Log("a")');
  w.run("test.nearest");
  await w.settled();
  expect(w.ran).toEqual([{ name: "Test TestA", cmd: "go test -v -run '^TestA$' ./internal" }]);
  expect(w.bases).toEqual([{ bare: "internal" }]);
  w.text("=== RUN   TestA\n--- PASS: TestA (0.00s)\n");
  expect(w.results.get("internal/p_test.go")?.byName.get("TestA")?.status).toBe("pass");
  w.text("--- FAIL: TestA (0.00s)\n", true);
  expect(w.results.get("internal/p_test.go")?.byName.get("TestA")?.status).toBe("fail");
});

test("test.file and test.all run without a test at the cursor", async () => {
  const w = setup("p_test.go", "helper");
  w.run("test.file");
  await w.settled(1);
  w.run("test.all");
  await w.settled(2);
  expect(w.ran.map((t) => t.cmd)).toEqual(["go test -v -run '^(TestA)$' .", "go test -fullpath -v ./..."]);
  // `./...` runs many packages, so its bare failure lines cannot be resolved against one folder.
  expect(w.bases).toEqual([{}, {}]);
  expect(w.failed).toEqual([]);
});

test("a test in a subfolder resolves bare failure lines against that folder", async () => {
  const w = setup("internal/git/git_test.go", 't.Log("a")');
  w.run("test.nearest");
  await w.settled();
  expect(w.bases).toEqual([{ bare: "internal/git" }]);
});

test("a Go module in a subfolder runs in it, with the package path inside the module", async () => {
  const tree = { "": ["sub/"], sub: ["go.mod", "src/"], "sub/src": ["p_test.go"] };
  const w = setup("sub/src/p_test.go", 't.Log("a")', {}, tree);
  w.run("test.nearest");
  await w.settled();
  expect(w.ran).toEqual([{ name: "Test TestA", cmd: "go test -C sub -v -run '^TestA$' ./src" }]);
  // the failure of a runtime test names only its file; the package folder is still the one in the workspace
  expect(w.bases).toEqual([{ mod: "sub", bare: "sub/src" }]);
});

test("test.all in a module in a subfolder runs the module, without the folder of a package", async () => {
  const tree = { "": ["sub/"], sub: ["go.mod", "src/"], "sub/src": ["p_test.go"] };
  const w = setup("sub/src/p_test.go", "helper", {}, tree);
  w.run("test.all");
  await w.settled();
  expect(w.ran.map((t) => t.cmd)).toEqual(["go test -C sub -fullpath -v ./..."]);
  // `./...` runs many packages, so a runtime failure names no package; only the module folder is known
  expect(w.bases).toEqual([{ mod: "sub" }]);
});

test("test.file runs the package when the file declares no test the editor recognises", async () => {
  const d = setup("notests.go", "helper");
  d.run("test.file");
  await d.settled();
  expect(d.ran.map((t) => t.cmd)).toEqual(["go test -v ."]);
  expect(d.failed).toEqual([]);
});

test("test.nearest fails outside a test, and without a runner for the file", () => {
  const a = setup("p_test.go", "helper");
  a.run("test.nearest");
  expect(a.failed).toEqual(["No test at the cursor"]);
  const b = setup("notes.md", "helper");
  b.run("test.file");
  expect(b.failed).toEqual(["No test runner for this file type"]);
  expect([...a.ran, ...b.ran]).toEqual([]);
});

test("test.last repeats the same command, also before there was one", async () => {
  const w = setup("p_test.go", 't.Log("a")');
  w.run("test.last");
  expect(w.failed).toEqual(["No test run yet: <Space>rn"]);
  w.run("test.nearest");
  await w.settled();
  w.run("test.last");
  expect(w.ran.map((t) => t.cmd)).toEqual(["go test -v -run '^TestA$' .", "go test -v -run '^TestA$' ."]);
});

test("test.last pressed right after test.nearest waits for detection instead of failing", async () => {
  const w = setup("p_test.go", 't.Log("a")');
  w.run("test.nearest");
  w.run("test.last");
  await w.settled(2);
  expect(w.failed).toEqual([]);
  expect(w.ran.map((t) => t.cmd)).toEqual(["go test -v -run '^TestA$' .", "go test -v -run '^TestA$' ."]);
});

test("a tests template of settings.json replaces the command; nearest needs its ${name}", async () => {
  const w = setup("a/p_test.go", 't.Log("a")', { go: "gotestsum -- -run ${name} ./${dir}" });
  w.run("test.nearest");
  await w.settled(1);
  w.run("test.all");
  await w.settled(2);
  expect(w.ran.map((t) => t.cmd)).toEqual(["gotestsum -- -run 'TestA' ./'a'", "go test -fullpath -v ./..."]);
  const v = setup("p_test.go", 't.Log("a")', { go: "gotestsum ./${dir}" });
  v.run("test.nearest");
  expect(v.failed).toEqual(["No ${name} in your tests.go command"]);
  v.run("test.file");
  await v.settled();
  expect(v.ran.map((t) => t.cmd)).toEqual(["gotestsum ./'.'"]);
});

test("a run keeps results that left the scrollback, and a newer run of the file silences the older one", async () => {
  const w = setup("p_test.go", 't.Log("a")');
  w.run("test.nearest");
  await w.settled(1);
  w.text("--- FAIL: TestA (0.00s)\n");
  w.text("--- PASS: TestB (0.00s)\n"); // TestA scrolled out
  const r = w.results.get("p_test.go")!.byName;
  expect([r.get("TestA")?.status, r.get("TestB")?.status]).toEqual(["fail", "pass"]);
  w.text("--- FAIL: TestA (0.00s)\n", true);
  w.replay(); // also after a run that never ended, it starts empty
  w.replay();
  w.text("--- PASS: TestA (0.00s)\n");
  expect(w.results.get("p_test.go")!.byName.get("TestA")?.status).toBe("pass");
  w.run("test.nearest");
  await w.settled(4); // the first run, two replays and the new one
  w.sinks[0]("--- PASS: TestC (0.00s)\n", false);
  expect(w.results.get("p_test.go")!.byName.has("TestC")).toBe(false);
});

test("test.nearest in a TS file detects the runner first, then runs the test from the package folder", async () => {
  const doc = 'it("adds", () => {\n  expect(1).toBe(1);\n});\n';
  const state = EditorState.create({
    doc,
    extensions: [javascript({ typescript: true })],
    selection: { anchor: doc.indexOf("expect") },
  });
  const ran: { name: string; cmd: string }[] = [];
  const bases: ({ bare?: string; cwd?: string; mod?: string } | undefined)[] = [];
  const c = {
    ed: { activePath: () => "web/src/a.test.ts", activeView: () => ({ state }) },
    files: {
      list: async (dir: string) =>
        dir === "web"
          ? [
              { name: "package.json", dir: false },
              { name: "pnpm-lock.yaml", dir: false },
            ]
          : [],
      readText: async () => ({ content: '{"devDependencies":{"vitest":"1"}}' }),
    },
    task: (t: { name: string; cmd: string }, o?: { problemBase?: ProblemBase }) => {
      ran.push(t);
      bases.push(o?.problemBase);
    },
    fail: () => {},
  } as unknown as Ctx;
  const cmds = new Map(testCommands(c, new TestResults(), () => ({})).map((x: Command) => [x.id, x]));
  cmds.get("test.nearest")!.run();
  await vi.waitFor(() => expect(ran).toHaveLength(1));
  expect(ran[0]).toEqual({ name: "Test adds", cmd: "cd web && pnpm exec vitest run --reporter=verbose -t 'adds' src/a.test.ts" });
  expect(bases).toEqual([{ cwd: "web" }]);
  cmds.get("test.last")!.run();
  expect(ran.map((t) => t.cmd)).toEqual(Array(2).fill(ran[0].cmd));
});

test("test.all stores only the results of tests this file declares", async () => {
  const w = setup("p_test.go", "helper");
  w.run("test.all");
  await w.settled();
  w.text("--- PASS: TestA (0.00s)\n--- FAIL: TestElsewhere (0.00s)\n", true);
  expect([...w.results.get("p_test.go")!.byName.keys()]).toEqual(["TestA"]);
});

test("a finished run that did not build says so once, and an overtaken run says nothing", async () => {
  const out = "FAIL\texample/p [build failed]\nFAIL\n";
  const w = setup("p_test.go", 't.Log("a")');
  w.run("test.nearest");
  await w.settled(1);
  w.text(out);
  expect(w.failed).toEqual([]);
  w.run("test.nearest");
  await w.settled(2); // the second run takes over the file
  w.sinks[0](out, true);
  expect(w.failed).toEqual([]);
  w.sinks[1](out, true);
  expect(w.failed).toEqual(["Tests did not build"]);
});

test("a tests.js template still detects the runner where the built-in command runs (<Space>ra, <Space>rf)", async () => {
  const ran: string[] = [];
  const c = {
    ed: { activePath: () => "a.test.ts", activeView: () => ({ state: EditorState.create({ extensions: [javascript()] }) }) },
    files: {
      list: async () => [{ name: "package.json", dir: false }],
      readText: async () => ({ content: '{"devDependencies":{"vitest":"1"}}' }),
    },
    task: (t: { cmd: string }) => ran.push(t.cmd),
    fail: () => {},
  } as unknown as Ctx;
  const cmds = new Map(testCommands(c, new TestResults(), () => ({ js: "t ${name}" })).map((x: Command) => [x.id, x]));
  cmds.get("test.all")!.run();
  await vi.waitFor(() => expect(ran).toEqual(["npx vitest run --reporter=verbose"]));
  cmds.get("test.file")!.run();
  await vi.waitFor(() => expect(ran[1]).toBe("npx vitest run --reporter=verbose a.test.ts"));
});

test("a build failure that scrolled out of the terminal is still reported at the end", async () => {
  const w = setup("p_test.go", 't.Log("a")');
  w.run("test.nearest");
  await w.settled();
  w.sinks[0]("FAIL\texample/p [build failed]\n", false);
  expect(w.failed).toEqual([]);
  w.sinks[0]("--- PASS: TestA (0.00s)\nPASS\n", true);
  expect(w.failed).toEqual(["Tests did not build"]);
});

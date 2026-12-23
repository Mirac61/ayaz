import { expect, test } from "vitest";
import { adapterFor, goAdapter, jsAdapter, pyAdapter, testCommand } from "../tests";
import { setLanguagePacks } from "../../lang/packs";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK]);

const at = (file: string, name?: string) => ({ file, name });

test("go commands for the three scopes", () => {
  expect(goAdapter.command("file", at("a_test.go"))).toBe("go test -v .");
  expect(goAdapter.command("file", at("internal/git/a_test.go"))).toBe("go test -v ./internal/git");
  expect(goAdapter.command("all", at("internal/git/a_test.go"))).toBe("go test -fullpath -v ./...");
  expect(goAdapter.command("nearest", at("a_test.go", "TestX"))).toBe("go test -v -run '^TestX$' .");
  expect(goAdapter.command("nearest", at("internal/git/a_test.go", "TestX"))).toBe("go test -v -run '^TestX$' ./internal/git");
  expect(() => goAdapter.command("nearest", at("a_test.go"))).toThrow();
});

test("go commands quote a folder with a space or a quote", () => {
  expect(goAdapter.command("file", at("my dir/a_test.go"))).toBe("go test -v './my dir'");
  expect(goAdapter.command("file", at("it's/a_test.go"))).toBe("go test -v './it'\\''s'");
});

test("a test name cannot start a second shell command", () => {
  const cmd = goAdapter.command("nearest", at("a_test.go", "Test $(rm -rf ~); echo 'x"));
  expect(cmd).toBe("go test -v -run '^Test $(rm -rf ~); echo '\\''x$' .");
});

// Real output of `go test -v` for a module with a passing, a failing and a skipped test and one test with subtests.
const GO_OUT = `=== RUN   TestOk
--- PASS: TestOk (0.00s)
=== RUN   TestBad
    a_test.go:6: no
--- FAIL: TestBad (0.00s)
=== RUN   TestSkipped
    a_test.go:7: later
--- SKIP: TestSkipped (0.00s)
=== RUN   TestSub
=== RUN   TestSub/good
=== RUN   TestSub/bad
    a_test.go:10: x
--- FAIL: TestSub (0.00s)
    --- PASS: TestSub/good (0.00s)
    --- FAIL: TestSub/bad (0.00s)
FAIL
FAIL	fix	0.187s
FAIL
`;

test("go parse: pass, fail, skip and subtests", () => {
  expect(goAdapter.parse(GO_OUT)).toEqual([
    { name: "TestOk", pkg: "fix", status: "pass", ms: 0 },
    { name: "TestBad", pkg: "fix", status: "fail", ms: 0 },
    { name: "TestSkipped", pkg: "fix", status: "skip", ms: 0 },
    { name: "TestSub", pkg: "fix", status: "fail", ms: 0 },
    { name: "TestSub/good", pkg: "fix", status: "pass", ms: 0 },
    { name: "TestSub/bad", pkg: "fix", status: "fail", ms: 0 },
  ]);
});

test("go parse: the same test name in two packages stays apart", () => {
  const out = "--- PASS: TestNew (0.00s)\nPASS\nok  \texample/a\t0.1s\n--- FAIL: TestNew (0.00s)\nFAIL\nFAIL\texample/b\t0.2s\n";
  expect(goAdapter.parse(out)).toEqual([
    { name: "TestNew", pkg: "example/a", status: "pass", ms: 0 },
    { name: "TestNew", pkg: "example/b", status: "fail", ms: 0 },
  ]);
});

test("go parse: durations in ms, ANSI colours and CRLF", () => {
  const out = "\x1b[32m--- PASS: TestSlow (1.25s)\x1b[0m\r\n\x1b[31m--- FAIL: TestB (0.01s)\x1b[0m\r\n";
  expect(goAdapter.parse(out)).toEqual([
    { name: "TestSlow", status: "pass", ms: 1250 },
    { name: "TestB", status: "fail", ms: 10 },
  ]);
});

test("go parse: empty output and unrelated lines give nothing", () => {
  expect(goAdapter.parse("")).toEqual([]);
  expect(goAdapter.parse("ok  \tfix\t0.1s\nPASS\n")).toEqual([]);
});

test("testCommand: the adapter's own command without a template", () => {
  expect(testCommand(goAdapter, "file", { file: "a/b_test.go" })).toBe("go test -v ./a");
});

test("testCommand: a template fills file, dir and name, all quoted", () => {
  const at = { file: "a b/x_test.go", name: "TestA; rm -rf ~" };
  expect(testCommand(goAdapter, "nearest", at, "t ${file} ${dir} ${name}")).toBe("t 'a b/x_test.go' 'a b' 'TestA; rm -rf ~'");
  expect(testCommand(goAdapter, "file", at, "t ${file}")).toBe("t 'a b/x_test.go'");
});

test("testCommand: nearest without ${name} throws; ${name} templates are for nearest, all is always built in", () => {
  expect(() => testCommand(goAdapter, "nearest", { file: "x_test.go", name: "TestA" }, "t ${file}")).toThrow(
    "No ${name} in your tests.go command",
  );
  expect(testCommand(goAdapter, "file", { file: "x_test.go" }, "t ${name}")).toBe("go test -v .");
  expect(testCommand(goAdapter, "all", { file: "x_test.go" }, "t ${file}")).toBe("go test -fullpath -v ./...");
});

test("goAdapter: the file scope runs only the tests the file declares", () => {
  expect(goAdapter.command("file", { file: "a/x_test.go", names: ["TestA", "TestB"] })).toBe(
    "go test -v -run '^(TestA|TestB)$' ./a",
  );
});

test("adapterFor picks by extension", () => {
  expect(adapterFor("internal/git/git_test.go")).toBe(goAdapter);
  expect(adapterFor("README.md")).toBeNull();
  expect(adapterFor("Makefile")).toBeNull();
  expect(adapterFor("src/a.test.ts")).toBe(jsAdapter);
  expect(adapterFor("a.mjs")).toBe(jsAdapter);
  expect(adapterFor("t/test_a.py")).toBe(pyAdapter);
});

const files = (tree: Record<string, string[]>, pkgs: Record<string, string> = {}) => ({
  list: async (dir: string) => {
    if (!(dir in tree)) {
      throw new Error("no such folder");
    }
    return tree[dir].map((name) => ({ name, dir: name.endsWith("/") })) as never;
  },
  readText: async (path: string) => ({ path, content: pkgs[path] ?? "", mtime: 1 }),
});

// A workspace with a Go module in a subfolder: `go.mod` sits next to `src/`, the workspace root has none.
const goFiles = files({
  "": ["notes.md", "sub/"],
  sub: ["go.mod", "src/"],
  "sub/src": ["p_test.go"],
});

test("go detect: the go.mod above the file names the module", async () => {
  expect(await goAdapter.detect!("sub/src/p_test.go", goFiles)).toEqual({ modDir: "sub" });
  expect(await goAdapter.detect!("sub/p_test.go", goFiles)).toEqual({ modDir: "sub" });
});

test("go detect: no go.mod anywhere leaves the command in the workspace root", async () => {
  expect(await goAdapter.detect!("a/p_test.go", files({ "": ["a/"], a: ["p_test.go"] }))).toEqual({});
  expect(await goAdapter.detect!("p_test.go", files({ "": ["p_test.go"] }))).toEqual({});
});

test("go detect: a folder that cannot be read does not stop the search", async () => {
  // the folder of the file is gone; the go.mod one level above is still found
  expect(await goAdapter.detect!("sub/src/p_test.go", files({ "": ["sub/"], sub: ["go.mod"] }))).toEqual({
    modDir: "sub",
  });
  // every folder fails, so no module is found
  const broken = {
    list: async () => {
      throw new Error("no such folder");
    },
    readText: async () => ({ path: "", content: "", mtime: 1 }),
  };
  expect(await goAdapter.detect!("a/p_test.go", broken)).toEqual({});
});

test("go detect: a go.mod in the workspace root needs no -C", async () => {
  const root = files({ "": ["go.mod", "internal/"], internal: ["p_test.go"] });
  expect(await goAdapter.detect!("internal/p_test.go", root)).toEqual({ modDir: "" });
});

test("go detect: nested modules pick the nearest go.mod above the file", async () => {
  const nested = files({
    "": ["go.mod", "internal/", "sub/"],
    internal: ["root_test.go"],
    sub: ["go.mod", "src/"],
    "sub/src": ["p_test.go"],
  });
  expect(await goAdapter.detect!("sub/src/p_test.go", nested)).toEqual({ modDir: "sub" });
  expect(await goAdapter.detect!("internal/root_test.go", nested)).toEqual({ modDir: "" });
});

test("go commands in a module in a subfolder run there, with the package path inside it", () => {
  const at = { file: "sub/src/p_test.go", modDir: "sub" };
  expect(goAdapter.command("nearest", { ...at, name: "TestA" })).toBe("go test -C sub -v -run '^TestA$' ./src");
  expect(goAdapter.command("file", at)).toBe("go test -C sub -v ./src");
  expect(goAdapter.command("file", { ...at, names: ["TestA"] })).toBe("go test -C sub -v -run '^(TestA)$' ./src");
  expect(goAdapter.command("all", at)).toBe("go test -C sub -fullpath -v ./...");
  // the module folder itself
  expect(goAdapter.command("file", { file: "sub/p_test.go", modDir: "sub" })).toBe("go test -C sub -v .");
});

test("go commands quote a module folder with a space", () => {
  expect(goAdapter.command("file", { file: "my mod/p_test.go", modDir: "my mod" })).toBe("go test -C 'my mod' -v .");
});

test("js detect: vitest from the nearest package.json, run from its folder", async () => {
  const f = files(
    { "": ["go.mod", "frontend/"], frontend: ["package.json", "bun.lock", "src/"], "frontend/src": ["a.test.ts"] },
    { "frontend/package.json": '{"devDependencies":{"vitest":"^5"}}' },
  );
  const found = await jsAdapter.detect!("frontend/src/a.test.ts", f);
  expect(found).toEqual({ runner: "vitest", pm: "bunx", pkgDir: "frontend" });
  expect(jsAdapter.command("nearest", { file: "frontend/src/a.test.ts", name: "adds (1)", ...found })).toBe(
    "cd frontend && bunx vitest run --reporter=verbose -t 'adds \\(1\\)' src/a.test.ts",
  );
  expect(jsAdapter.command("file", { file: "frontend/src/a.test.ts", ...found })).toBe(
    "cd frontend && bunx vitest run --reporter=verbose src/a.test.ts",
  );
  expect(jsAdapter.command("all", { file: "frontend/src/a.test.ts", ...found })).toBe(
    "cd frontend && bunx vitest run --reporter=verbose",
  );
});

test("js detect: jest, pnpm and npx by the lock file; jest named in a script counts", async () => {
  const pnpm = files({ "": ["package.json", "pnpm-lock.yaml"] }, { "package.json": '{"scripts":{"test":"jest --ci"}}' });
  expect(await jsAdapter.detect!("a.test.js", pnpm)).toEqual({ runner: "jest", pm: "pnpm exec", pkgDir: "" });
  const npm = files({ "": ["package.json"] }, { "package.json": '{"dependencies":{"jest":"1"}}' });
  expect(await jsAdapter.detect!("a.test.js", npm)).toEqual({ runner: "jest", pm: "npx", pkgDir: "" });
});

test("js detect: bun without vitest or jest, node otherwise, nothing without a package.json", async () => {
  const bun = files({ "": ["package.json", "bunfig.toml"] }, { "package.json": "{}" });
  expect((await jsAdapter.detect!("a.test.ts", bun)).runner).toBe("bun");
  const node = files({ "": ["package.json"] }, { "package.json": "not json" });
  expect((await jsAdapter.detect!("a.test.ts", node)).runner).toBe("node");
  expect(await jsAdapter.detect!("a/b.test.ts", files({ "": ["a/"], a: ["b.test.ts"] }))).toEqual({});
});

test("js commands: jest, bun and node, with and without a package folder", () => {
  expect(jsAdapter.command("file", { file: "a.test.js", runner: "jest", pm: "npx", pkgDir: "" })).toBe(
    "npx jest --verbose --runTestsByPath a.test.js",
  );
  expect(jsAdapter.command("nearest", { file: "p/a.test.ts", name: "x", runner: "bun", pkgDir: "p" })).toBe(
    "cd p && bun test -t 'x' ./a.test.ts",
  );
  expect(jsAdapter.command("nearest", { file: "a.test.mjs", name: "it's", runner: "node" })).toBe(
    "node --test --test-name-pattern 'it'\\''s' a.test.mjs",
  );
  expect(jsAdapter.command("all", { file: "a.test.mjs" })).toBe("node --test");
  expect(() => jsAdapter.command("nearest", { file: "a.test.ts" })).toThrow();
});

test("js commands: a test name cannot start a second shell command", () => {
  const cmd = jsAdapter.command("nearest", { file: "a.test.ts", name: "x'; rm -rf ~; echo '", runner: "jest", pm: "npx" });
  expect(cmd).toBe("npx jest --verbose -t 'x'\\''; rm -rf ~; echo '\\''' --runTestsByPath a.test.ts");
});

// Real output of `vitest run --reporter=verbose` (v5, project "node") for a passing, a failing and a skipped test.
const VITEST_OUT = `
 RUN  v5.1.0 /work/frontend

 ✓ |node| src/fxv.test.ts > adds 1ms
 × |node| src/fxv.test.ts > group > fails here 2ms
   → expected 1 to be 2 // Object.is equality
 ↓ |node| src/fxv.test.ts > group > is skipped
 ✓ |node| src/fxv.test.ts > group > nested ok 0ms

 Test Files  1 failed (1)
      Tests  1 failed | 2 passed | 1 skipped (4)
`;

test("js parse: vitest verbose output, describe paths are dropped", () => {
  expect(jsAdapter.parse(VITEST_OUT)).toEqual([
    { name: "adds", status: "pass", ms: 1 },
    { name: "fails here", status: "fail", ms: 2 },
    { name: "is skipped", status: "skip" },
    { name: "nested ok", status: "pass", ms: 0 },
  ]);
});

// NOT run here (bun test is not allowed in this sandbox): the format from the bun docs.
const BUN_OUT = `bun test v1.2.0

src/a.test.ts:
(pass) adds [0.50ms]
(fail) group > fails here [1.20ms]
(skip) group > is skipped
(todo) later
`;

test("js parse: bun test output", () => {
  expect(jsAdapter.parse(BUN_OUT)).toEqual([
    { name: "adds", status: "pass", ms: 1 },
    { name: "fails here", status: "fail", ms: 1 },
    { name: "is skipped", status: "skip" },
    { name: "later", status: "skip" },
  ]);
});

// NOT run here (jest is not installed): the format from the jest docs for `--verbose`.
const JEST_OUT = `PASS src/a.test.js
  group
    ✓ adds (2 ms)
    ✕ fails here (13 ms)
    ○ skipped is skipped
`;

test("js parse: jest verbose output, ANSI colours first", () => {
  expect(jsAdapter.parse(JEST_OUT)).toEqual([
    { name: "adds", status: "pass", ms: 2 },
    { name: "fails here", status: "fail", ms: 13 },
    { name: "is skipped", status: "skip" },
  ]);
  expect(jsAdapter.parse("\x1b[32m    ✓\x1b[0m \x1b[90madds (2 ms)\x1b[0m\r\n")).toEqual([
    { name: "adds", status: "pass", ms: 2 },
  ]);
});

// Node's spec reporter (the default of `node --test`) marks results with ✔ and ✖, unlike vitest and jest.
const NODE_OUT = `
▶ adds
  ✔ adds (0.5ms)
▶ group
  ✖ fails here (1.2ms)
ℹ tests 2
ℹ pass 1
ℹ fail 1
`;

test("js parse: node --test markers", () => {
  expect(jsAdapter.parse(NODE_OUT)).toEqual([
    { name: "adds", status: "pass", ms: 1 },
    { name: "fails here", status: "fail", ms: 1 },
  ]);
});

test("js parse: noise gives nothing", () => {
  expect(jsAdapter.parse("")).toEqual([]);
  expect(jsAdapter.parse("Tests  1 failed\n → expected 1\n")).toEqual([]);
});

test("jest takes a file target by path, so a bracket folder matches itself", () => {
  const at = { file: "src/[id]/a.test.js", runner: "jest" as const, pm: "npx", pkgDir: "" };
  expect(jsAdapter.command("file", at)).toBe("npx jest --verbose --runTestsByPath 'src/[id]/a.test.js'");
  expect(jsAdapter.command("all", at)).toBe("npx jest --verbose");
});

test("js parse: a skipped title ending in a duration keeps it, a passed one loses it", () => {
  expect(jsAdapter.parse("(skip) times out after 100ms\n(pass) works [0.5ms]\n")).toEqual([
    { name: "times out after 100ms", status: "skip" },
    { name: "works", status: "pass", ms: 1 },
  ]);
});

test("py commands: pytest through python3 for the three scopes", () => {
  expect(pyAdapter.command("all", at("t/test_a.py"))).toBe("python3 -m pytest -v");
  expect(pyAdapter.command("file", at("t/test_a.py"))).toBe("python3 -m pytest -v t/test_a.py");
  expect(pyAdapter.command("nearest", at("t/test_a.py", "test_x"))).toBe("python3 -m pytest -v 't/test_a.py::test_x'");
  expect(pyAdapter.command("nearest", at("test_a.py", "TestA::test_x"))).toBe("python3 -m pytest -v 'test_a.py::TestA::test_x'");
  expect(() => pyAdapter.command("nearest", at("test_a.py"))).toThrow();
});

// NOT run here (pytest is not installed): written after the `-v` format in the pytest docs.
const PY_OUT = `============================= test session starts ==============================
platform linux -- Python 3.12.1, pytest-8.3.2, pluggy-1.5.0 -- /usr/bin/python3
collecting ... collected 6 items

test_sample.py::test_ok PASSED                                           [ 16%]
test_sample.py::test_bad FAILED                                          [ 33%]
test_sample.py::test_later SKIPPED (not yet)                             [ 50%]
test_sample.py::TestGroup::test_in_class PASSED                          [ 66%]
test_sample.py::test_param[1-a b] PASSED                                 [ 83%]
test_sample.py::test_param[2-c] FAILED                                   [100%]

=========================== short test summary info ============================
FAILED test_sample.py::test_bad - assert 1 == 2
`;

test("py parse: pytest -v output; parameters fold into the function name", () => {
  expect(pyAdapter.parse(PY_OUT)).toEqual([
    { name: "test_ok", pkg: "test_sample.py", status: "pass" },
    { name: "test_bad", pkg: "test_sample.py", status: "fail" },
    { name: "test_later", pkg: "test_sample.py", status: "skip" },
    { name: "TestGroup::test_in_class", pkg: "test_sample.py", status: "pass" },
    { name: "test_param", pkg: "test_sample.py", status: "pass" },
    { name: "test_param", pkg: "test_sample.py", status: "fail" },
  ]);
});

test("py parse: XFAIL, XPASS and ERROR, and the summary lines are not results", () => {
  const out =
    "a/test_x.py::test_a XFAIL  [ 33%]\na/test_x.py::test_b XPASS  [ 66%]\na/test_x.py::test_c ERROR  [100%]\nERROR a/test_x.py::test_c - boom\n";
  expect(pyAdapter.parse(out).map((r) => [r.name, r.status])).toEqual([
    ["test_a", "skip"],
    ["test_b", "pass"],
    ["test_c", "fail"],
  ]);
});

test("py parse: a param id with a status word in it, and a path with a space", () => {
  const out = "test_a.py::test_x[label PASSED] FAILED  [ 50%]\nmy tests/test_a.py::test_y PASSED  [100%]\n";
  expect(pyAdapter.parse(out)).toEqual([
    { name: "test_x", pkg: "test_a.py", status: "fail" },
    { name: "test_y", pkg: "my tests/test_a.py", status: "pass" },
  ]);
});

// the two lines CodeRabbit reproduced with pytest 8.3.2 on PR #71
test("py parse: the status after the last `]`, and nothing from the summary section", () => {
  const out = [
    "test_a.py::test_x[label] PASSED more] FAILED [ 50%]",
    "test_a.py::test_summary FAILED [100%]",
    "=================================== FAILURES ===================================",
    '    assert False, "b.py::test_z PASSED"',
    "=========================== short test summary info ============================",
    "FAILED test_a.py::test_summary - AssertionError: b.py::test_z PASSED",
  ].join("\n");
  expect(pyAdapter.parse(out).map((r) => [r.name, r.status])).toEqual([
    ["test_x", "fail"],
    ["test_summary", "fail"],
  ]);
});

// Real `go test -v` output (go 1.27): a type error, a syntax error, `-run` without a match, a green run.
const GO_BUILD = `# example/broken [example/broken.test]
broken/b_test.go:5:40: cannot use "a" (untyped string constant) as int value in variable declaration
FAIL\texample/broken [build failed]
FAIL
`;
const GO_SETUP = `# example/broken
broken/b_test.go:5:33: expected operand, found '}'
FAIL\texample/broken [setup failed]
FAIL
`;
const GO_NONE = `testing: warning: no tests to run
PASS
ok  \texample/ok\t0.078s [no tests to run]
`;
// `./...` over one broken and one green package
const GO_ALL = `# example/broken [example/broken.test]
broken/b_test.go:5:40: cannot use "a" (untyped string constant) as int value in variable declaration
FAIL\texample/broken [build failed]
=== RUN   TestA
--- PASS: TestA (0.00s)
PASS
ok  \texample/ok\t(cached)
FAIL
`;
const GO_GREEN = `=== RUN   TestA
--- PASS: TestA (0.00s)
PASS
ok  \texample/ok\t0.222s
`;

test("go problem: a broken build, an empty run, and silence on green", () => {
  expect(goAdapter.problem!(GO_BUILD)).toBe("Tests did not build");
  expect(goAdapter.problem!(GO_SETUP.replace(/\n/g, "\r\n"))).toBe("Tests did not build");
  expect(goAdapter.problem!(`\x1b[31m${GO_BUILD}\x1b[0m`)).toBe("Tests did not build");
  expect(goAdapter.problem!(GO_NONE)).toBe("No tests ran");
  expect(goAdapter.problem!(GO_GREEN)).toBeNull();
  expect(goAdapter.problem!("")).toBeNull();
  expect(goAdapter.problem!("    a_test.go:3: got [build failed]\n" + GO_GREEN)).toBeNull();
});

test("go problem: ./... reports one broken package, and an unmatched package beside results is fine", () => {
  expect(goAdapter.problem!(GO_ALL)).toBe("Tests did not build");
  expect(goAdapter.problem!(GO_NONE + GO_GREEN)).toBeNull();
});

test("js parse: node --test skip and todo lines", () => {
  const out = `﹣ skipped one (0.02ms) # SKIP
﹣ skipped why (0.01ms) # no net
✔ todo one (0.02ms) # TODO
⚠ todo failing (0.05ms) # later
`;
  expect(jsAdapter.parse(out).map((r) => [r.name, r.status])).toEqual([
    ["skipped one", "skip"],
    ["skipped why", "skip"],
    ["todo one", "pass"],
    ["todo failing", "skip"],
  ]);
});

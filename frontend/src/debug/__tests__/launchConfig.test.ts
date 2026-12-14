import { expect, test } from "vitest";
import { goAdapter, lldbAdapter, pythonAdapter } from "../adapters";
import {
  adapterForType,
  launchArgs,
  mergeConfigs,
  parseEnvFile,
  parseLaunch,
  substitute,
  type LaunchConfig,
} from "../launchConfig";

const EXAMPLE = `{
  // VS Code's format
  "version": "0.2.0",
  "configurations": [
    { "name": "Server", "type": "go", "request": "launch", "program": "\${workspaceFolder}/cmd/server", "args": ["--port", "8080"], "env": { "DEBUG": "1" }, },
    { "name": "Current file", "type": "python", "request": "launch", "program": "\${file}", "cwd": "\${fileDirname}" },
  ],
}`;

const cfg = (o: Record<string, unknown> = {}): LaunchConfig => ({ name: "n", type: "go", request: "launch", ...o });
const parse = (configurations: unknown) => parseLaunch(JSON.stringify({ configurations }), "f.json");

test("parseLaunch reads comments and trailing commas", () => {
  const r = parseLaunch(EXAMPLE, ".vscode/launch.json");
  expect(r.errors).toEqual([]);
  expect(r.configs.map((c) => c.name)).toEqual(["Server", "Current file"]);
});

test("parseLaunch drops bad entries, names them and keeps the rest", () => {
  const r = parse([
    { type: "go", request: "launch" },
    cfg({ name: "ok" }),
    cfg({ name: "ok" }),
    cfg({ name: "run", request: "run" }),
    cfg({ name: "task", preLaunchTask: { type: "shell" } }),
    null,
  ]);
  expect(r.configs.map((c) => c.name)).toEqual(["ok"]);
  expect(parse([{ name: "x", request: "launch" }]).errors).toEqual(['f.json: configuration 1 needs a "name" and a "type"']);
  expect(r.errors).toEqual([
    'f.json: configuration 1 needs a "name" and a "type"',
    'f.json: configuration 3: the name "ok" is used twice',
    'f.json: configuration 4 ("run"): "request" must be "launch" or "attach"',
    'f.json: configuration 5 ("task"): "preLaunchTask" must be a task name',
    'f.json: configuration 6 needs a "name" and a "type"',
  ]);
});

test("parseLaunch: no list, broken JSON, compounds ignored", () => {
  for (const text of ["{}", "null", '{"configurations":{}}']) {
    expect(parseLaunch(text, "f.json")).toEqual({ configs: [], errors: ['f.json: "configurations" must be a list'] });
  }
  const broken = parseLaunch("{ nope", "f.json");
  expect(broken.configs).toEqual([]);
  expect(broken.errors).toHaveLength(1);
  expect(broken.errors[0]).toMatch(/^f\.json: .+/);
  expect(parseLaunch('{"configurations":[],"compounds":[{"name":"c"}],"inputs":[]}', "f")).toEqual({ configs: [], errors: [] });
});

test("mergeConfigs: the first list wins by name and comes first", () => {
  const merged = mergeConfigs([cfg({ name: "b", from: "ayaz" })], [cfg({ name: "a" }), cfg({ name: "b", from: "vscode" })]);
  expect(merged.map((c) => [c.name, c.from])).toEqual([
    ["b", "ayaz"],
    ["a", undefined],
  ]);
});

test("adapterForType knows the table and nothing else", () => {
  expect(adapterForType("go")).toBe(goAdapter);
  expect(adapterForType("python")).toBe(pythonAdapter);
  expect(adapterForType("debugpy")).toBe(pythonAdapter);
  for (const t of ["lldb", "cppdbg", "codelldb"]) {
    expect(adapterForType(t)).toBe(lldbAdapter);
  }
  for (const t of ["coreclr", "x", "constructor"]) {
    expect(adapterForType(t)).toBeNull();
  }
});

test("substitute fills the four variables everywhere and leaves the input alone", () => {
  const input = cfg({
    program: "${file}",
    args: ["${fileBasename}", "${workspaceFolder}:${fileDirname}", 8, true],
    env: { DIR: "${workspaceFolder}", PLAIN: "$HOME {x}" },
  });
  const before = structuredClone(input);
  expect(substitute(input, { root: "/w", file: "cmd/a.go" })).toEqual(
    cfg({
      program: "/w/cmd/a.go",
      args: ["a.go", "/w:/w/cmd", 8, true],
      env: { DIR: "/w", PLAIN: "$HOME {x}" },
    }),
  );
  expect(input).toEqual(before);
});

test("substitute refuses unknown variables and file variables without a file", () => {
  expect(() => substitute(cfg({ args: ["a", "${env:HOME}"] }), { root: "/w" })).toThrow(
    'Unknown variable "${env:HOME}" in "args[1]"',
  );
  expect(() => substitute(cfg({ env: { A: "${foo}" } }), { root: "/w" })).toThrow('Unknown variable "${foo}" in "env.A"');
  for (const v of ["file", "fileDirname", "fileBasename"]) {
    expect(() => substitute(cfg({ cwd: `\${${v}}` }), { root: "/w" })).toThrow("needs an open file");
  }
});

test("launchArgs: relative, absolute and missing program", () => {
  expect(launchArgs(cfg({ program: "cmd/server" }), goAdapter, "/w").program).toBe("/w/cmd/server");
  expect(launchArgs(cfg({ program: "/x/y" }), goAdapter, "/w").program).toBe("/x/y");
  expect(launchArgs(cfg(), goAdapter, "/w")).toEqual({ program: "/w", args: goAdapter.launch("/w", "/w") });
  expect(() => launchArgs(cfg({ program: 1 }), goAdapter, "/w")).toThrow('"program" of "n" must be a string');
});

test("launchArgs: config fields override the defaults, own fields stay out, unknown ones pass", () => {
  const { args } = launchArgs(
    cfg({
      preLaunchTask: "build",
      postDebugTask: "x",
      args: ["-v"],
      env: { A: "1" },
      cwd: "/c",
      substitutePath: [{ from: "a", to: "b" }],
    }),
    goAdapter,
    "/w",
  );
  expect(args).toEqual({
    mode: "debug",
    program: "/w",
    cwd: "/c",
    console: "integratedTerminal",
    args: ["-v"],
    env: { A: "1" },
    substitutePath: [{ from: "a", to: "b" }],
  });
});

test("launchArgs: mode auto becomes debug, or test of the folder for a _test.go file", () => {
  const go = (program: string, mode = "auto") => launchArgs(cfg({ program, mode }), goAdapter, "/w").args;
  expect(go("p/main.go")).toMatchObject({ mode: "debug", program: "/w/p/main.go" });
  expect(go("p/a_test.go")).toMatchObject({ mode: "test", program: "/w/p", cwd: "/w/p" });
  expect(go("p/a_test.go", "test")).toMatchObject({ mode: "test", program: "/w/p", cwd: "/w/p" });
  expect(go("p/a.go", "test")).toMatchObject({ cwd: "/w/p" });
  expect(go("p", "test")).toMatchObject({ mode: "test", program: "/w/p", cwd: "/w/p" });
  expect(launchArgs(cfg({ program: "p/a_test.go", mode: "test", cwd: "/c" }), goAdapter, "/w").args).toMatchObject({ cwd: "/c" });
  expect(go("p/a_test.go", "exec")).toMatchObject({ mode: "exec", program: "/w/p/a_test.go" });
  expect(launchArgs(cfg({ mode: "auto" }), pythonAdapter, "/w").args).toMatchObject({ mode: "auto" });
});

test("launchArgs: a Python module run sends no program", () => {
  const { args } = launchArgs(cfg({ type: "python", module: "flask" }), pythonAdapter, "/w");
  expect(args).toMatchObject({ module: "flask", cwd: "/w" });
  expect(args).not.toHaveProperty("program");
  expect(launchArgs(cfg({ type: "python", code: "print()" }), pythonAdapter, "/w").args).not.toHaveProperty("program");
});

test("parseLaunch takes a file with a byte order mark", () => {
  expect(parseLaunch("\uFEFF" + EXAMPLE, "f").configs).toHaveLength(2);
});

test("parseEnvFile reads KEY=value lines and skips the rest", () => {
  const text = [
    "\uFEFF# comment",
    "",
    "A=1",
    "export B = two words ",
    'C="quoted"',
    "D='single'",
    "E=a=b",
    "F=",
    'G="half',
    "H=${HOME}",
    "not a line",
    "=nokey",
  ].join("\r\n");
  expect(parseEnvFile(text)).toEqual({
    A: "1",
    B: "two words",
    C: "quoted",
    D: "single",
    E: "a=b",
    F: "",
    G: '"half',
    H: "${HOME}",
  });
});

test("a Windows drive or UNC program is not put under the root again", () => {
  for (const program of ["C:\\project/cmd/server", "d:/x/y", "\\\\host\\share\\app"]) {
    const config = { name: "a", type: "python", request: "launch" as const, program };
    expect(launchArgs(config, pythonAdapter, "C:\\project").program).toBe(program);
  }
});

test("a Go test file at a drive root keeps the root's separator", () => {
  const config = { name: "a", type: "go", request: "launch" as const, mode: "auto", program: "C:\\a_test.go" };
  expect(launchArgs(config, goAdapter, "C:\\p").program).toBe("C:\\");
  expect(launchArgs({ ...config, program: "C:\\pkg\\a_test.go" }, goAdapter, "C:\\p").program).toBe("C:\\pkg");
});

test("a backslash in a Unix file name is not a separator", () => {
  const config = { name: "a", type: "go", request: "launch" as const, mode: "test", program: "pkg/a\\b_test.go" };
  expect(launchArgs(config, goAdapter, "/w").program).toBe("/w/pkg");
});

test("a Windows path without a drive keeps its folder", () => {
  const config = { name: "a", type: "go", request: "launch" as const, mode: "test", program: "\\pkg\\a_test.go" };
  expect(launchArgs(config, goAdapter, "C:\\p").program).toBe("\\pkg");
});

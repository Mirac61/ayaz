import { go } from "@codemirror/lang-go";
import { EditorState } from "@codemirror/state";
import { afterEach, expect, test, vi } from "vitest";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { debugCommands } from "../debug";

const SRC = `package p

import "testing"

func TestA(t *testing.T) {
	t.Log("a")
}

func helper() {}
`;

// A workbench with one open file; the cursor sits on the first occurrence of `at`.
// `current` is the open buffer's own path (absolute outside the folder); `dirty` the unsaved buffers' paths.
function setup(path: string | null, at: string, { current = path, dirty = [] as string[] } = {}) {
  const state = EditorState.create({ doc: SRC, extensions: [go()], selection: { anchor: SRC.indexOf(at) } });
  const started: unknown[] = [];
  const failed: string[] = [];
  const saved: string[] = [];
  const c = {
    ed: {
      activePath: () => path,
      activeView: () => ({ state }),
      current: () => (current === null ? null : { path: current }),
      buffers: {
        dirty: () => dirty.map((p) => ({ path: p })),
        saveDirty: async () => void saved.push(...dirty.splice(0)),
      },
      emit() {},
    },
    dbg: { start: async (o: unknown) => void started.push(o) },
    fail: (m: string) => failed.push(m),
  } as unknown as Ctx;
  const run = () =>
    debugCommands(c)
      .find((x) => x.id === "debug.test")!
      .run();
  return { started, failed, saved, run };
}

test("debug.test starts the test under the cursor", async () => {
  const w = setup("p_test.go", 't.Log("a")');
  await w.run();
  expect(w.started).toEqual([{ test: "TestA" }]);
  expect(w.failed).toEqual([]);
});

test("debug.test fails outside a test and in a file that isn't Go, and starts nothing", async () => {
  const a = setup("p_test.go", "helper");
  await a.run();
  expect(a.failed).toEqual(["No test at the cursor"]);
  const b = setup("p.test.ts", 't.Log("a")');
  await b.run();
  expect(b.failed).toEqual(["Debugging a test works for Go files only"]);
  expect(a.started.concat(b.started)).toEqual([]);
});

test("debug.test: a Go file that isn't a test file has no test at the cursor", async () => {
  const w = setup("p.go", 't.Log("a")');
  await w.run();
  expect(w.failed).toEqual(["No test at the cursor"]);
  expect(w.started).toEqual([]);
});

test("debug.test: no workspace file (outside the folder or a head:// view, activePath is null) starts nothing", async () => {
  const w = setup(null, 't.Log("a")');
  await w.run();
  expect(w.failed).toEqual(["Debugging a test works for Go files only"]);
  expect(w.started).toEqual([]);
});

test("debug.test: a Go file outside the folder says so instead of 'Go files only'", async () => {
  const w = setup(null, 't.Log("a")', { current: "/usr/lib/go/src/fmt/p_test.go" });
  await w.run();
  expect(w.failed).toEqual(["Debugging a test works for files in the workspace only"]);
  expect(w.started).toEqual([]);
});

test("debug.test: unsaved Go files of the test's package are written first; other packages and non-Go files aren't", async () => {
  const a = setup("pkg/p_test.go", 't.Log("a")', { dirty: ["pkg/p.go"] });
  await a.run();
  expect(a.failed).toEqual([]);
  expect(a.saved).toEqual(["pkg/p.go"]);
  expect(a.started).toEqual([{ test: "TestA" }]);
  const b = setup("pkg/p_test.go", 't.Log("a")', { dirty: ["pkg/sub/q.go", "other/p.go", "pkg/README.md"] });
  await b.run();
  expect(b.failed).toEqual([]);
  expect(b.saved).toEqual([]);
  expect(b.started).toEqual([{ test: "TestA" }]);
});

// A folder with these launch.json files and a localStorage of its own.
// `broken` paths fail to read with that text instead.
// `run` is how the preLaunchTask's command ends; `log` records the order of command and start.
function launchSetup(
  tree: Record<string, string>,
  broken: Record<string, string> = {},
  run = { code: 0, output: "", timedOut: false },
  { status = "idle", file: open = "main.go" as string | null } = {},
) {
  const log: string[] = [];
  const located: unknown[] = [];
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
  });
  const started: (
    { config?: { name: string; from?: string }; fileEnv?: Record<string, string>; file?: string | null } | undefined
  )[] = [];
  const said: string[] = [];
  let picker: PickerSource | null = null;
  const c = {
    ws: { root: "/p" },
    files: {
      readText: async (path: string) => {
        if (path in broken) {
          throw new Error(broken[path]);
        }
        if (!(path in tree)) {
          throw new Error(`open /p/${path}: no such file or directory`);
        }
        return { content: tree[path] };
      },
      runCommand: async (cmd: string) => {
        log.push(`run ${cmd}`);
        if (run.code === -2) {
          throw new Error("boom");
        }
        return run;
      },
    },
    tasks: async () => [
      { name: "build", cmd: "go build ${file}" },
      { name: "sub", cmd: "echo $(cat ${file})" },
    ],
    qf: { set: (title: string, items: unknown[]) => located.push(title, ...items) },
    ed: {
      activePath: () => "main.go",
      current: () => (open === null ? null : { path: open }),
      cursorLine: () => 1,
      appendOutput: async (text: string) => void log.push(`out ${text}`),
    },
    dbg: { status, start: async (o?: object) => void (started.push(o), log.push("start")) },
    say: (m: string) => said.push(m),
    fail: (m: string) => said.push(m),
    setPicker: (p: PickerSource) => (picker = p),
  } as unknown as Ctx;
  const cmds = debugCommands(c);
  const runCmd = async (id: string) => await cmds.find((x) => x.id === id)!.run();
  const items = () => picker!.query("", () => {});
  const pick = async (label: string) =>
    picker!.pick(
      (await items()).find((i) => i.label === label)!,
      0,
    );
  const choose = async (name: string) => {
    await runCmd("debug.configs");
    await pick(name);
    await tick();
  };
  return { tree, c, started, said, log, located, run: runCmd, items, pick, choose, picker: () => picker };
}
const file = (...configurations: object[]) => JSON.stringify({ configurations });
const conf = (name: string, from?: string) => ({ name, type: "go", request: "launch", from });
afterEach(() => vi.unstubAllGlobals());
const tick = () => new Promise((r) => setTimeout(r));

test("debug.configs without any launch.json says so", async () => {
  const w = launchSetup({});
  await w.run("debug.configs");
  expect(w.said).toEqual(["No launch configurations (.ayaz/launch.json or .vscode/launch.json)"]);
  expect(w.picker()).toBeNull();
});

test("debug.configs lists .vscode, and .ayaz wins by name; a broken entry is reported", async () => {
  const only = launchSetup({ ".vscode/launch.json": file(conf("A")) });
  await only.run("debug.configs");
  expect((await only.items()).map((i) => [i.label, i.hint])).toEqual([["A", "go · launch"]]);

  const both = launchSetup({
    ".ayaz/launch.json": file(conf("A", "ayaz"), { name: "bad" }),
    ".vscode/launch.json": file(conf("A", "vscode"), conf("B")),
  });
  await both.run("debug.configs");
  expect((await both.items()).map((i) => i.label)).toEqual(["A", "B"]);
  expect(both.said).toEqual(['.ayaz/launch.json: configuration 2 needs a "name" and a "type"']);
  await both.pick("A");
  expect(both.started[0]?.config?.from).toBe("ayaz");
});

test("debug.start repeats the chosen configuration, and falls back to the file once it is gone", async () => {
  const w = launchSetup({ ".vscode/launch.json": file(conf("A"), conf("B")) });
  await w.run("debug.start");
  await w.run("debug.configs");
  await w.pick("B");
  await w.run("debug.start");
  await w.run("debug.continue");
  w.tree[".vscode/launch.json"] = file(conf("A"));
  await w.run("debug.start");
  expect(w.started.map((o) => o?.config?.name)).toEqual([undefined, "B", "B", "B", undefined]);
});

test("a missing launch.json is silent, also in Windows' words; any other read error is reported", async () => {
  const vscode = { ".vscode/launch.json": file(conf("A")) };
  const win = launchSetup(vscode, { ".ayaz/launch.json": "open C:\\p: The system cannot find the path specified." });
  await win.run("debug.configs");
  expect(win.said).toEqual([]);
  const denied = launchSetup(vscode, { ".ayaz/launch.json": "permission denied" });
  await denied.run("debug.configs");
  expect(denied.said).toEqual([".ayaz/launch.json: permission denied"]);
  expect((await denied.items()).map((i) => i.label)).toEqual(["A"]);
});

test("envFile is read from the folder before the start", async () => {
  const w = launchSetup({
    ".vscode/launch.json": file(
      { ...conf("A"), envFile: "${workspaceFolder}/debug.env" },
      { ...conf("B"), envFile: "debug.env" },
    ),
    "debug.env": "MADE_UP=1",
  });
  for (const name of ["A", "B"]) {
    await w.run("debug.configs");
    await w.pick(name);
    await tick();
  }
  expect(w.started.map((o) => o?.fileEnv)).toEqual([{ MADE_UP: "1" }, { MADE_UP: "1" }]);
});

test("envFile under a Windows folder may use backslashes", async () => {
  const w = launchSetup({
    ".vscode/launch.json": file({ ...conf("A"), envFile: "${workspaceFolder}\\debug.env" }),
    "debug.env": "MADE_UP=1",
  });
  w.c.ws.root = "C:\\p";
  await w.run("debug.configs");
  await w.pick("A");
  await tick();
  expect(w.started.map((o) => o?.fileEnv)).toEqual([{ MADE_UP: "1" }]);
});

test("a missing envFile or one outside the folder starts nothing and names the path", async () => {
  const bad = ["${workspaceFolder}/gone.env", "/etc/x.env", "../x.env", "${workspaceFolder}/../x.env", ["a.env"]];
  bad.push("C:/x.env", "\\\\host\\x.env", "sub\\..\\x.env", "${env:HOME}/x.env");
  const w = launchSetup({ ".vscode/launch.json": file(...bad.map((envFile, i) => ({ ...conf(`c${i}`), envFile }))) });
  for (const [i] of bad.entries()) {
    await w.run("debug.configs");
    await w.pick(`c${i}`);
    await tick();
  }
  expect(w.started).toEqual([]);
  expect(w.said).toEqual([
    "Can't read envFile /p/gone.env: open /p/gone.env: no such file or directory",
    "envFile is outside the folder: /etc/x.env",
    "envFile is outside the folder: ../x.env",
    "envFile is outside the folder: /p/../x.env",
    '"envFile" of "c4" must be a string',
    "envFile is outside the folder: C:/x.env",
    "envFile is outside the folder: \\\\host\\x.env",
    "envFile is outside the folder: sub\\..\\x.env",
    'Unknown variable "${env:HOME}" in "envFile"',
  ]);
});

const pre = (preLaunchTask: string) => ({ ".vscode/launch.json": file({ ...conf("A"), preLaunchTask }) });

test("preLaunchTask runs first, with ${file} filled in, and the start follows exit 0", async () => {
  const w = launchSetup(pre("build"), {}, { code: 0, output: "ok\n", timedOut: false });
  await w.choose("A");
  expect(w.log).toEqual(["run go build 'main.go'", "out ok\n", "start"]);
  expect(w.located).toEqual([]);
});

test("a failed or timed out preLaunchTask starts nothing and lists the lines", async () => {
  const failed = launchSetup(pre("build"), {}, { code: 2, output: "main.go:3:5: undefined: x\n", timedOut: false });
  await failed.choose("A");
  expect(failed.started).toEqual([]);
  expect(failed.located).toEqual(["preLaunchTask build", { path: "main.go", line: 3, col: 4, len: 0, text: "undefined: x" }]);
  expect(failed.said[failed.said.length - 1]).toBe('preLaunchTask "build" failed (exit 2)');

  const slow = launchSetup(pre("build"), {}, { code: -1, output: "", timedOut: true });
  await slow.choose("A");
  expect(slow.started).toEqual([]);
  expect(slow.said[slow.said.length - 1]).toBe('preLaunchTask "build" timed out');
});

test("an unknown preLaunchTask runs nothing", async () => {
  const w = launchSetup(pre("nope"));
  await w.choose("A");
  expect(w.log).toEqual([]);
  expect(w.said).toEqual([
    'preLaunchTask "nope" is not a task (settings.json tasks, Makefile, Taskfile.yml, .vscode/tasks.json)',
  ]);
});

test("a configuration without preLaunchTask starts at once, and one build runs at a time", async () => {
  const plain = launchSetup({ ".vscode/launch.json": file(conf("A")) });
  await plain.choose("A");
  expect(plain.log).toEqual(["start"]);

  const w = launchSetup(pre("build"));
  await w.run("debug.configs");
  await Promise.all([w.pick("A"), w.pick("A")]);
  await tick();
  expect(w.log.filter((l) => l.startsWith("run"))).toHaveLength(1);
  expect(w.said).toContain("preLaunchTask is still running");
});

test("after a build ended, also with an error, the next one runs", async () => {
  for (const code of [0, -2]) {
    const w = launchSetup(pre("build"), {}, { code, output: "", timedOut: false });
    await w.choose("A");
    await w.choose("A");
    expect(w.log.filter((l) => l.startsWith("run"))).toHaveLength(2);
  }
});

test("while debugging nothing is built; the debugger says it is busy", async () => {
  const w = launchSetup(pre("build"), {}, undefined, { status: "running" });
  await w.choose("A");
  expect(w.log).toEqual(["start"]);
});

test("a preLaunchTask whose variables cannot be filled runs nothing and says why", async () => {
  const noFile = launchSetup(pre("build"), {}, undefined, { file: null });
  await noFile.choose("A");
  expect(noFile.said).toEqual(['Task "build" needs an open file']);
  const inSub = launchSetup(pre("sub"));
  await inSub.choose("A");
  expect(inSub.said).toHaveLength(1);
  expect(inSub.said[0]).toMatch(/^Task "sub": /);
  expect([...noFile.log, ...inSub.log]).toEqual([]);
});

test("a build that ends after the folder was left starts nothing and says nothing", async () => {
  const w = launchSetup(pre("build"), {}, { code: 1, output: "x\n", timedOut: false });
  w.c.files.runCommand = async () => {
    (w.c.dbg as { disposed: boolean }).disposed = true;
    return { code: 1, output: "x\n", timedOut: false };
  };
  await w.choose("A");
  expect(w.log).toEqual([]);
  expect(w.said).toEqual(["preLaunchTask \"build\": go build 'main.go'"]);
});

test("switching files while the build runs does not change what is launched", async () => {
  const w = launchSetup(pre("build"), {}, { code: 0, output: "", timedOut: false });
  w.c.files.runCommand = async () => {
    w.c.ed.activePath = () => "other.go";
    return { code: 0, output: "", timedOut: false };
  };
  await w.choose("A");
  expect(w.started.map((o) => o?.file)).toEqual(["main.go"]);
});

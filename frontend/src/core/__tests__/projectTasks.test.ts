import { expect, test, vi } from "vitest";
import { makeTargets, projectTasks, slnProjects, taskfileTasks, vscodeTasks } from "../projectTasks";

test("makeTargets reads plain targets and skips variables, patterns and dot targets", () => {
  const text = "CC := gcc\n.PHONY: all\nall build: deps\n\techo hi\n%.o: %.c\ntest:\nFOO = a:b\n";
  expect(makeTargets(text)).toEqual(["all", "build", "test"]);
});

test("taskfileTasks reads the keys under tasks only", () => {
  const text =
    "version: '3'\nvars:\n  A: b\ntasks:\n  build:\n    cmds:\n      - x\n  dev:server:\n    cmds: []\nincludes:\n  other: ./x\n";
  expect(taskfileTasks(text)).toEqual(["build", "dev:server"]);
});

test("projectTasks puts settings tasks first and survives unreadable files", async () => {
  const list = async () => [
    { name: "Makefile", dir: false },
    { name: "Taskfile.yml", dir: false },
  ];
  const read = async (n: string) => {
    if (n === "Taskfile.yml") {
      throw new Error("x");
    }
    return "run:\n";
  };
  expect(await projectTasks(list, read, { lint: "pnpm lint" })).toEqual([
    { name: "lint", cmd: "pnpm lint" },
    { name: "make run", cmd: "make run" },
  ]);
});

const COURSE_TASKS_JSON = `{
    "version": "2.0.0",
    "tasks": [
        {
            "label": "lab1a: build",
            "type": "shell",
            "command": "cmake --build Labor1_Template/lab1a/build",
            "options": { "cwd": "\${workspaceFolder}" },
            "problemMatcher": ["$gcc"]
        },
        {
            "label": "lab1b: build",
            "type": "shell",
            "command": "cmake --build Labor1_Template/lab1b/build",
            "options": { "cwd": "\${workspaceFolder}" },
            "problemMatcher": ["$gcc"]
        },
        {
            "label": "sim: qemu starten",
            "type": "shell",
            "command": "./qemu.sh",
            "options": { "cwd": "\${workspaceFolder}/sim-lab1a" },
            "isBackground": true,
            "problemMatcher": {
                "owner": "sim",
                "pattern": { "regexp": "^QEMU_FEHLER: (.*)$", "message": 1 },
                "background": {
                    "activeOnStart": true,
                    "beginsPattern": "^QEMU_START",
                    "endsPattern": "^QEMU_READY"
                }
            }
        },
        {
            "label": "sim: qemu beenden",
            "type": "shell",
            "command": "pkill -f '[q]emu-system-riscv32.*lab1a_sim.elf' || true",
            "problemMatcher": []
        }
    ]
}`;

test("vscodeTasks reads the course project's tasks.json fixture", () => {
  expect(vscodeTasks(COURSE_TASKS_JSON)).toEqual([
    { name: "lab1a: build", cmd: "cmake --build Labor1_Template/lab1a/build" },
    { name: "lab1b: build", cmd: "cmake --build Labor1_Template/lab1b/build" },
    { name: "sim: qemu starten", cmd: "cd 'sim-lab1a' && ./qemu.sh" },
    { name: "sim: qemu beenden", cmd: "pkill -f '[q]emu-system-riscv32.*lab1a_sim.elf' || true" },
  ]);
});

test("vscodeTasks strips JSONC comments and trailing commas and returns [] on bad input", () => {
  const jsonc = `\uFEFF{
    // comment
    "version": "2.0.0",
    "tasks": [
      /* block */
      { "label": "check", "command": "cargo check", },
    ],
  }`;
  expect(vscodeTasks(jsonc)).toEqual([{ name: "check", cmd: "cargo check" }]);
  expect(vscodeTasks("")).toEqual([]);
  expect(vscodeTasks("{broken")).toEqual([]);
  expect(vscodeTasks("null")).toEqual([]);
  expect(vscodeTasks("[]")).toEqual([]);
  expect(vscodeTasks("{}")).toEqual([]);
  expect(vscodeTasks('{ "tasks": {} }')).toEqual([]);
});

test("vscodeTasks skips unsupported task types, missing fields and unsupported variables", () => {
  const raw = JSON.stringify({
    version: "2.0.0",
    tasks: [
      null,
      { command: "echo no-label" },
      { label: "   ", command: "echo blank-label" },
      { label: "no-cmd", dependsOn: ["a", "b"] },
      { label: "blank-cmd", command: "  " },
      { label: "npm-task", type: "npm", script: "build", command: "npm" },
      { label: "cmd-var", type: "shell", command: "echo ${command:foo}" },
      { label: "mixed-var", type: "shell", command: "${workspaceFolder}/run ${command:foo}" },
      { label: "arg-var", type: "shell", command: "echo", args: ["${input:bar}"] },
      { label: "cwd-var", type: "shell", command: "echo", options: { cwd: "${file}" } },
      { label: "label-${file}", type: "shell", command: "echo ok" },
      { label: "env-var", type: "shell", command: "echo ok", options: { env: { X: "${env:PATH}" } } },
      { label: "bad-env-key", type: "shell", command: "echo ok", options: { env: { "A B": "1" } } },
      { label: "bad-args", type: "shell", command: "echo ok", args: [{ value: "x", quoting: "strong" }] },
      { label: "kept", type: "process", command: "cmake", args: ["--version"] },
    ],
  });
  expect(vscodeTasks(raw)).toEqual([{ name: "kept", cmd: "cmake --version" }]);
});

test("vscodeTasks quotes args, expands workspaceFolder and prefixes cwd and env", () => {
  const raw = JSON.stringify({
    version: "2.0.0",
    tasks: [
      {
        label: "args",
        type: "shell",
        command: "cmake",
        args: ["--target", "my app", "it's", "${workspaceFolder}/build", ""],
      },
      {
        label: "cwd-env",
        type: "shell",
        command: "make",
        options: {
          cwd: "${workspaceFolder}/a/b",
          env: { CC: "gcc", FLAGS: "-O2 'debug'" },
        },
      },
      {
        label: "proc-space",
        type: "process",
        command: "${workspaceFolder}/my tools/run",
        args: ["ok"],
        options: { cwd: "${workspaceFolder}//-dash" },
      },
      {
        label: "bare-dash-cwd",
        type: "shell",
        command: "pwd",
        options: { cwd: "-dash" },
      },
    ],
  });
  expect(vscodeTasks(raw)).toEqual([
    { name: "args", cmd: "cmake --target 'my app' 'it'\\''s' ./build ''" },
    { name: "cwd-env", cmd: "cd 'a/b' && (export CC='gcc' FLAGS='-O2 '\\''debug'\\'''; make)" },
    { name: "proc-space", cmd: "cd './-dash' && '../my tools/run' ok" },
    { name: "bare-dash-cwd", cmd: "cd './-dash' && pwd" },
  ]);
});

test("vscodeTasks keeps the first task on duplicate labels", () => {
  const raw = JSON.stringify({
    tasks: [
      { label: "build", type: "npm", command: "ignored" },
      { label: "build", type: "shell", command: "make first" },
      { label: "build", type: "shell", command: "make second" },
    ],
  });
  expect(vscodeTasks(raw)).toEqual([{ name: "build", cmd: "make first" }]);
});

test("projectTasks appends .vscode/tasks.json after Makefile targets and lets settings.json win", async () => {
  const list = async () => [
    { name: ".vscode", dir: true },
    { name: "Makefile", dir: false },
  ];
  const read = async (n: string) => {
    if (n === "Makefile") {
      return "clean:\n";
    }
    if (n === ".vscode/tasks.json") {
      return COURSE_TASKS_JSON;
    }
    throw new Error("missing");
  };
  expect(await projectTasks(list, read, { "lab1a: build": "custom build" })).toEqual([
    { name: "lab1a: build", cmd: "custom build" },
    { name: "make clean", cmd: "make clean" },
    { name: "lab1b: build", cmd: "cmake --build Labor1_Template/lab1b/build" },
    { name: "sim: qemu starten", cmd: "cd 'sim-lab1a' && ./qemu.sh" },
    { name: "sim: qemu beenden", cmd: "pkill -f '[q]emu-system-riscv32.*lab1a_sim.elf' || true" },
  ]);

  const readNoVscode = async (n: string) => {
    if (n === "Makefile") {
      return "clean:\n";
    }
    throw new Error("ENOENT");
  };
  expect(await projectTasks(list, readNoVscode, { "lab1a: build": "custom build" })).toEqual([
    { name: "lab1a: build", cmd: "custom build" },
    { name: "make clean", cmd: "make clean" },
  ]);
});

test("projectTasks does not read .vscode/tasks.json when the root has no .vscode folder", async () => {
  const read = vi.fn(async (n: string) => {
    if (n === "Makefile") {
      return "clean:\n";
    }
    throw new Error("ENOENT");
  });
  // a file named .vscode is not the folder
  const list = async () => [
    { name: ".vscode", dir: false },
    { name: "Makefile", dir: false },
  ];
  expect(await projectTasks(list, read, {})).toEqual([{ name: "make clean", cmd: "make clean" }]);
  expect(read.mock.calls.map(([n]) => n)).not.toContain(".vscode/tasks.json");
});

test("vscodeTasks: labels are trimmed and ${workspaceFolder} is resolved, a long gap after a trailing comma is fine", () => {
  const text = `{"tasks":[{"label":"  a  b ","command":"x"},{"label":"in \${workspaceFolder}","command":"y"},{"label":"z","command":"z"},${" ".repeat(300)}]}`;
  expect(vscodeTasks(text).map((t) => t.name)).toEqual(["a b", "in .", "z"]);
});

test("slnProjects reads .sln and .slnx, backslashes become slashes, folders and non-C# are skipped", () => {
  const sln = [
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Desk", "src\\Desk\\Desk.csproj", "{1}"',
    'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "src", "src", "{2}"',
    'Project("{F2A71F9B-5D33-465A-A702-920D77279786}") = "Lib", "Lib\\Lib.fsproj", "{3}"',
  ].join("\n");
  expect(slnProjects(sln)).toEqual(["src/Desk/Desk.csproj"]);
  const slnx =
    '<Solution><Folder Name="/x/"><Project Path="src/Web/Web.csproj" /></Folder><Project Path="A/A.fsproj" /></Solution>';
  expect(slnProjects(slnx)).toEqual(["src/Web/Web.csproj"]);
});

test("projectTasks offers dotnet tasks: solution, single csproj, nothing for several csproj", async () => {
  const files =
    (...n: string[]) =>
    async () =>
      n.map((name) => ({ name, dir: false }));
  const slnText =
    '<Solution><Project Path="Desk/Desk.csproj" /><Project Path="Web/Web.csproj" /><Project Path="Web.Tests/Web.Tests.csproj" /></Solution>';
  const t = await projectTasks(files("Makefile", "Demo.slnx"), async (n) => (n === "Makefile" ? "all:\n" : slnText), {});
  expect(t.map((x) => x.name)).toEqual([
    "make all",
    "dotnet build",
    "dotnet test",
    "dotnet run Desk",
    "dotnet run Web",
    "dotnet watch Desk",
    "dotnet watch Web",
  ]);
  expect(t.find((x) => x.name === "dotnet run Web")!.cmd).toBe("dotnet run --project Web/Web.csproj");
  expect(t.find((x) => x.name === "dotnet test")!.cmd).toBe("dotnet test Demo.slnx");

  const one = await projectTasks(files("App.csproj"), async () => "", {});
  expect(one.map((x) => x.cmd)).toEqual(["dotnet build", "dotnet run", "dotnet watch", "dotnet test"]);
  expect(await projectTasks(files("A.csproj", "B.csproj"), async () => "", {})).toEqual([]);

  const spaced = await projectTasks(files("D.slnx"), async () => '<Project Path="My App/My App.csproj" />', {});
  expect(spaced.find((x) => x.name === "dotnet run My App")!.cmd).toBe("dotnet run --project 'My App/My App.csproj'");
});

test("vscodeTasks: ${workspaceFolder} still means the root after the cd, env is exported before the command runs", () => {
  const raw = JSON.stringify({
    tasks: [
      { label: "up", type: "shell", command: "${workspaceFolder}/tools/build", options: { cwd: "${workspaceFolder}/app" } },
      { label: "deep", type: "shell", command: "x", args: ["${workspaceFolder}/o"], options: { cwd: "a/b" } },
      { label: "env", type: "shell", command: 'printf "$FOO"', options: { env: { FOO: "bar" } } },
      { label: "out", type: "shell", command: "${workspaceFolder}/x", options: { cwd: "../other" } },
    ],
  });
  expect(vscodeTasks(raw)).toEqual([
    { name: "up", cmd: "cd 'app' && ../tools/build" },
    { name: "deep", cmd: "cd 'a/b' && x ../../o" },
    { name: "env", cmd: "(export FOO='bar'; printf \"$FOO\")" },
  ]);
});

test("projectTasks: package.json scripts run with the lockfile's manager, else the setting's", async () => {
  const pkg = JSON.stringify({ scripts: { build: "vite build", "a b": "true" }, devDependencies: {} });
  const read = async (n: string) => (n === "package.json" ? pkg : "");
  const run = async (lock: string[], pm?: "npm" | "pnpm" | "bun") =>
    (await projectTasks(async () => ["package.json", ...lock].map((name) => ({ name, dir: false })), read, {}, pm)).map(
      (t) => t.cmd,
    );
  expect(await run([], "bun")).toEqual(["bun run build", "bun run 'a b'"]);
  expect(await run([])).toEqual(["npm run build", "npm run 'a b'"]);
  // the project's own choice wins over the setting
  expect((await run(["pnpm-lock.yaml"], "bun"))[0]).toBe("pnpm run build");
  expect((await run(["bun.lock"], "npm"))[0]).toBe("bun run build");
  expect((await run(["bun.lockb"]))[0]).toBe("bun run build");
  expect((await run(["package-lock.json"], "pnpm"))[0]).toBe("npm run build");
  expect((await run(["yarn.lock"], "pnpm"))[0]).toBe("yarn run build");
});

test("projectTasks: a broken or script-less package.json adds nothing", async () => {
  const list = async () => [{ name: "package.json", dir: false }];
  for (const text of ["{", "null", "{}", '{"scripts": null}']) {
    expect(await projectTasks(list, async () => text, {})).toEqual([]);
  }
});

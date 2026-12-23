import { expect, test } from "vitest";
import { fakeAdapter } from "../../debug/fakeAdapter";
import { Debugger, type DebugEditor, type DebugStatus } from "../debugger";
import { setLanguagePacks } from "../../lang/packs";
import { CPP_PACK, CSHARP_PACK, NATIVE_PACKS, RUST_PACK } from "../../lang/__tests__/nativePacks";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);

const tick = () => new Promise((r) => setTimeout(r, 10));

function setup(breakpoints: Record<string, number[]> = { "main.go": [6] }, active: string | null = null) {
  const log: string[] = [];
  const statuses: DebugStatus[] = [];
  const ed: DebugEditor = {
    breakpoints: () => breakpoints,
    activePath: () => active,
    openAt: async (path, line) => void log.push(`open ${path}:${line}`),
    setDebugLine: (path, line) => void log.push(`line ${path ?? "none"}${path ? `:${line}` : ""}`),
    appendOutput: async (text) => void log.push(`out ${text.trim()}`),
  };
  const f = fakeAdapter({
    answer: (m) =>
      m.command === "stackTrace"
        ? { stackFrames: [{ id: 1, name: "main", line: 6, column: 1, source: { path: "/p/main.go" } }] }
        : undefined,
    closeOnDisconnect: true,
  });
  const said: string[] = [];
  let connects = 0;
  const dbg = new Debugger(
    "/p",
    ed,
    () => (connects++, f.transport),
    (s) => statuses.push(s),
    (t) => said.push(t),
  );
  return { f, log, statuses, said, dbg, connects: () => connects };
}

test("start sends the loaded buffers' breakpoints; a stop opens the file at the line and marks it", async () => {
  const { f, log, statuses, dbg } = setup();
  await dbg.start();
  expect(f.requests.find((r) => r.command === "setBreakpoints")?.arguments.breakpoints).toEqual([{ line: 6 }]);
  expect(statuses).toEqual(["starting", "running"]);
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 1 } });
  await tick();
  expect(statuses[statuses.length - 1]).toBe("paused");
  expect(log).toEqual(["open main.go:6", "line main.go:6"]);
});

test("stepping clears the marked line, sends the step, and says so when the program runs or nothing debugs", async () => {
  const { f, log, said, dbg } = setup();
  await dbg.step("next");
  expect(said.pop()).toContain("Not debugging");
  await dbg.start();
  await dbg.step("next");
  expect(said.pop()).toContain("running");
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 2 } });
  await tick();
  log.length = 0;
  await dbg.step("stepIn");
  expect(log).toEqual(["line none"]);
  expect(f.requests[f.requests.length - 1]).toEqual({ command: "stepIn", arguments: { threadId: 2 } });
});

test("program output goes to the buffer; the end clears the line and the status goes back to idle", async () => {
  const { f, log, statuses, dbg } = setup();
  await dbg.start();
  f.push({ type: "event", event: "output", body: { category: "stdout", output: "i = 3\n" } });
  f.push({ type: "event", event: "terminated" });
  await tick();
  expect(log).toEqual(["out i = 3", "line none"]);
  expect(statuses.slice(-2)).toEqual(["ended", "idle"]);
  expect(dbg.status).toBe("idle");
});

test("a second start while debugging is refused; after stop it works again", async () => {
  const { said, dbg, f } = setup();
  await dbg.start();
  await dbg.start();
  expect(said.pop()).toContain("Already debugging");
  await dbg.stop();
  expect(f.got).toContain("disconnect");
  expect(dbg.status).toBe("idle");
});

test("breakpoints changed while debugging reach the adapter; with no session nothing is sent", async () => {
  const { f, dbg } = setup();
  dbg.breakpointsChanged("main.go", [1]);
  expect(f.requests).toEqual([]);
  await dbg.start();
  dbg.breakpointsChanged("main.go", [1, 2]);
  await tick();
  expect(f.requests[f.requests.length - 1].arguments.breakpoints).toEqual([{ line: 1 }, { line: 2 }]);
  dbg.breakpointsChanged("main.go", [{ line: 1, condition: "x == 1" }]);
  await tick();
  expect(f.requests[f.requests.length - 1].arguments.breakpoints).toEqual([{ line: 1, condition: "x == 1" }]);
});

test("a failed launch rejects and leaves the debugger idle", async () => {
  const f = fakeAdapter({ failLaunch: true });
  const statuses: DebugStatus[] = [];
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => null,
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
  };
  const dbg = new Debugger(
    "/p",
    ed,
    () => f.transport,
    (s) => statuses.push(s),
    () => {},
  );
  await expect(dbg.start()).rejects.toThrow("could not launch process");
  expect(dbg.status).toBe("idle");
  expect(statuses[statuses.length - 1]).toBe("idle");
});

test("variables: nothing while running; when stopped Locals comes open and Globals (expensive) stays closed", async () => {
  const f = fakeAdapter({
    answer: (m) => {
      if (m.command === "stackTrace") {
        return { stackFrames: [{ id: 9, name: "main", line: 6, column: 1, source: { path: "/p/main.go" } }] };
      }
      if (m.command === "scopes") {
        const globals = { name: "Globals", variablesReference: 2, expensive: true };
        return { scopes: [{ name: "Locals", variablesReference: 1 }, globals] };
      }
      if (m.command === "variables") {
        const i = { name: "i", value: "3", type: "int", variablesReference: 0 };
        return { variables: m.arguments.variablesReference === 1 ? [i] : [] };
      }
      return undefined;
    },
  });
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => null,
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
  };
  const dbg = new Debugger(
    "/p",
    ed,
    () => f.transport,
    () => {},
    () => {},
  );
  await dbg.start();
  expect(await dbg.variables()).toBeNull(); // running
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 1 } });
  await tick();
  const rows = (await dbg.variables())!;
  const summary = rows.map((r) => [r.name, r.open, r.children?.map((c) => c.name)]);
  expect(summary).toEqual([
    ["Locals", true, ["i"]],
    ["Globals", false, undefined],
  ]);
  expect(f.requests.find((r) => r.command === "scopes")?.arguments).toEqual({ frameId: 9 });
  await dbg.toggleRow(rows[1]); // opening Globals loads it then
  expect(rows[1].open).toBe(true);
  expect(f.requests[f.requests.length - 1]).toEqual({ command: "variables", arguments: { variablesReference: 2 } });
});

test("start picks the adapter for the active file and passes its id to connect", async () => {
  let passedAdapter = "";
  const f = fakeAdapter();
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "internal/foo/bar.go",
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
  };
  const dbg = new Debugger(
    "/p",
    ed,
    (adapter) => {
      passedAdapter = adapter;
      return f.transport;
    },
    () => {},
    () => {},
  );
  await dbg.start();
  expect(passedAdapter).toBe("go");
  const launchReq = f.requests.find((r) => r.command === "launch");
  expect(launchReq?.arguments).toEqual({ mode: "debug", program: "/p/internal/foo", cwd: "/p", console: "integratedTerminal" });
  await dbg.stop();
});

test("start picks python adapter for .py files with file path as target", async () => {
  let passedAdapter = "";
  const f = fakeAdapter();
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "scripts/run.py",
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
  };
  const dbg = new Debugger(
    "/p",
    ed,
    (adapter) => {
      passedAdapter = adapter;
      return f.transport;
    },
    () => {},
    () => {},
  );
  await dbg.start();
  expect(passedAdapter).toBe("python");
  const launchReq = f.requests.find((r) => r.command === "launch");
  expect(launchReq?.arguments).toEqual({
    request: "launch",
    program: "/p/scripts/run.py",
    cwd: "/p",
    console: "integratedTerminal",
  });
  await dbg.stop();
});

test("start picks lldb adapter for .rs files", async () => {
  let passedAdapter = "";
  const f = fakeAdapter();
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "src/main.rs",
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
  };
  const dbg = new Debugger(
    "/p",
    ed,
    (adapter) => {
      passedAdapter = adapter;
      return f.transport;
    },
    () => {},
    () => {},
  );
  await dbg.start();
  expect(passedAdapter).toBe("lldb");
  const launchReq = f.requests.find((r) => r.command === "launch");
  expect(launchReq?.arguments).toEqual({
    request: "launch",
    program: "/p/target/debug",
    cwd: "/p",
    console: "integratedTerminal",
  });
  await dbg.stop();
});

test("watch expressions evaluate in the frame and prepend a Watch scope to variables", async () => {
  const { f, dbg } = setup();
  dbg.addWatch("i + 1");
  dbg.addWatch("total");
  expect(dbg.watchesList).toEqual(["i + 1", "total"]);
  await dbg.start();
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 1 } });
  await tick();

  const rows = await dbg.variables();
  expect(rows?.[0].name).toBe("Watch");
  expect(rows?.[0].children?.map((c) => [c.name, c.value])).toEqual([
    ["i + 1", "val(i + 1)"],
    ["total", "val(total)"],
  ]);

  dbg.removeWatch("i + 1");
  expect(dbg.watchesList).toEqual(["total"]);
});

test("evaluate calls evaluate request on the active session frame", async () => {
  const { f, dbg } = setup();
  await dbg.start();
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 1 } });
  await tick();

  const res = await dbg.evaluate("myVar");
  expect(res.result).toBe("val(myVar)");
});

test("runInTerminal forwards adapter request to editor", async () => {
  let terminalLaunched: any = null;
  const f = fakeAdapter();
  const nothing = async () => {};
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => null,
    openAt: nothing,
    setDebugLine: () => {},
    appendOutput: nothing,
    runInTerminal: async (args) => {
      terminalLaunched = args;
      return { processId: 999 };
    },
  };
  const dbg = new Debugger(
    "/p",
    ed,
    () => f.transport,
    () => {},
    () => {},
  );
  await dbg.start();
  f.push({ type: "request", seq: 15, command: "runInTerminal", arguments: { args: ["./main"], cwd: "/p" } });
  await tick();
  expect(terminalLaunched).toEqual({ args: ["./main"], cwd: "/p" });
  expect(f.got).toContain("response:runInTerminal:true");
});

test("frames and activeFrameId exposed on Debugger and updated on selectFrame", async () => {
  const { f, dbg } = setup();
  await dbg.start();
  f.push({ type: "event", event: "stopped", body: { reason: "breakpoint", threadId: 1 } });
  await tick();

  expect(dbg.frames).toHaveLength(1);
  expect(dbg.frames[0].name).toBe("main");
  expect(dbg.activeFrameId).toBe(1);
  expect(dbg.relative("/p/src/main.go")).toBe("src/main.go");
  expect(dbg.relative("/usr/lib/go/src/fmt/print.go")).toBe("/usr/lib/go/src/fmt/print.go");

  dbg.selectFrame(1);
  expect(dbg.activeFrameId).toBe(1);
});

const launchArgs = (f: ReturnType<typeof setup>["f"]) => f.requests.find((r) => r.command === "launch")?.arguments;

test("start({ test }) launches Delve in test mode for just that test; without it the launch stays a plain debug", async () => {
  const t = setup({}, "pkg/foo_test.go");
  await t.dbg.start({ test: "TestFoo" });
  // cwd is the package folder, as with `go test`, so a test's testdata/ resolves
  expect(launchArgs(t.f)).toMatchObject({
    mode: "test",
    program: "/p/pkg",
    cwd: "/p/pkg",
    args: ["-test.run", "^TestFoo$", "-test.v"],
  });
  const plain = setup();
  await plain.dbg.start();
  expect(launchArgs(plain.f)).toMatchObject({ mode: "debug" });
  expect(launchArgs(plain.f)).not.toHaveProperty("args");
});

test("start({ test }) with an adapter that can't debug a test fails before the adapter is started", async () => {
  const t = setup({}, "tool.py");
  await expect(t.dbg.start({ test: "TestFoo" })).rejects.toThrow("No debug-test support for python");
  expect(t.connects()).toBe(0);
  expect(t.f.got).toEqual([]);
});

const launched = (f: ReturnType<typeof fakeAdapter>) => f.requests.find((r) => r.command === "launch")?.arguments;

test("start with a launch configuration sends its program, args, env and cwd with the variables filled in", async () => {
  const { f, dbg } = setup({}, "cmd/main.go");
  await dbg.start({
    config: {
      name: "Server",
      type: "go",
      request: "launch",
      program: "${fileDirname}",
      args: ["--root", "${workspaceFolder}"],
      env: { FILE: "${fileBasename}" },
      cwd: "${workspaceFolder}/run",
    },
  });
  expect(launched(f)).toEqual({
    mode: "debug",
    program: "/p/cmd",
    cwd: "/p/run",
    console: "integratedTerminal",
    args: ["--root", "/p"],
    env: { FILE: "main.go" },
  });
});

test("start without a configuration still sends the adapter's own arguments", async () => {
  const { f, dbg } = setup({}, "cmd/main.go");
  await dbg.start();
  expect(launched(f)).toEqual({ mode: "debug", program: "/p/cmd", cwd: "/p", console: "integratedTerminal" });
});

test("a configuration that cannot work starts no adapter", async () => {
  const { dbg, connects } = setup();
  const base = { name: "n", type: "go", request: "launch" as const };
  await expect(dbg.start({ config: { ...base, args: ["${env:HOME}"] } })).rejects.toThrow("${env:HOME}");
  await expect(dbg.start({ config: { ...base, type: "coreclr" } })).rejects.toThrow('No debug adapter for type "coreclr"');
  await expect(dbg.start({ config: { ...base, request: "attach" } })).rejects.toThrow("Attach is not supported yet");
  expect(connects()).toBe(0);
  expect(dbg.status).toBe("idle");
});

test("a configuration's env wins over its envFile, and envFile never reaches the adapter", async () => {
  const { f, dbg } = setup();
  await dbg.start({
    config: { name: "n", type: "go", request: "launch", envFile: "${workspaceFolder}/debug.env", env: { B: "config" } },
    fileEnv: { A: "${not-a-variable}", B: "file" },
  });
  expect(launched(f).env).toEqual({ A: "${not-a-variable}", B: "config" });
  expect(launched(f)).not.toHaveProperty("envFile");
});

test("envFile with an env that is no object starts nothing", async () => {
  const { dbg, connects } = setup();
  const config = { name: "n", type: "lldb", request: "launch" as const, env: ["A=1"] };
  await expect(dbg.start({ config, fileEnv: { B: "2" } })).rejects.toThrow('"env" of "n" must be an object');
  expect(connects()).toBe(0);
});

test("a disposed debugger starts no adapter, until it is attached again", async () => {
  const { dbg, connects } = setup();
  dbg.dispose();
  await dbg.start();
  expect(connects()).toBe(0);
  dbg.attach();
  await dbg.start();
  expect(connects()).toBe(1);
});

test("a failing resolve says why and starts nothing; without io a Go file starts as before", async () => {
  const f = fakeAdapter({ closeOnDisconnect: true });
  let connects = 0;
  const said: string[] = [];
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "Web/Program.cs",
    openAt: async () => {},
    setDebugLine: () => {},
    appendOutput: async () => {},
  };
  const dbg = new Debugger(
    "/p",
    ed,
    () => (connects++, f.transport),
    () => {},
    (t) => said.push(t),
    {
      list: async () => [],
      read: async () => "",
    },
  );
  await dbg.start();
  expect(said).toEqual(["No .csproj above Web/Program.cs"]);
  expect(connects).toBe(0);

  const go = setup({}, "main.go");
  await go.dbg.start();
  expect(go.connects()).toBe(1);
});

test("a second start while the project is still being read opens no second adapter", async () => {
  const f = fakeAdapter({ closeOnDisconnect: true });
  let connects = 0;
  const said: string[] = [];
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "Web/Program.cs",
    openAt: async () => {},
    setDebugLine: () => {},
    appendOutput: async () => {},
  };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const dbg = new Debugger(
    "/p",
    ed,
    () => (connects++, f.transport),
    () => {},
    (t) => said.push(t),
    {
      list: async (d) => (await gate, d === "Web" ? [{ name: "Web.csproj", dir: false }] : []),
      read: async () => "",
    },
  );
  const first = dbg.start();
  await dbg.start();
  expect(said).toEqual(["Already debugging: <Space>dq stops it"]);
  release();
  await first;
  expect(connects).toBe(0);
});

test("a resolve that fails after dispose says nothing", async () => {
  const said: string[] = [];
  const ed: DebugEditor = {
    breakpoints: () => ({}),
    activePath: () => "Web/Program.cs",
    openAt: async () => {},
    setDebugLine: () => {},
    appendOutput: async () => {},
  };
  let holder!: Debugger;
  holder = new Debugger(
    "/p",
    ed,
    () => fakeAdapter({}).transport,
    () => {},
    (t) => said.push(t),
    {
      list: async () => (holder.dispose(), []),
      read: async () => "",
    },
  );
  await holder.start();
  expect(said).toEqual([]);
});

test("without the Python pack a .py file and a python config are refused, not handed to Delve", async () => {
  setLanguagePacks([]);
  const file = setup({}, "tool.py");
  await expect(file.dbg.start()).rejects.toThrow("needs the Python language pack");
  const config = setup();
  await expect(config.dbg.start({ config: { name: "p", type: "debugpy", request: "launch" }, file: null })).rejects.toThrow(
    "needs the Python language pack",
  );
  expect([file.connects(), config.connects()]).toEqual([0, 0]);
  setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);
});

test("without the C# pack a .cs file is refused; with it, markup files start netcoredbg too", async () => {
  setLanguagePacks([]);
  const cs = setup({}, "Web/Program.cs");
  await expect(cs.dbg.start()).rejects.toThrow("needs the C# language pack");
  expect(cs.connects()).toBe(0);
  setLanguagePacks([CSHARP_PACK]);
  // the pack serves .cs only, netcoredbg starts from a .razor file too
  const razor = setup({}, "Web/Index.razor");
  await razor.dbg.start();
  expect(razor.connects()).toBe(1);
  setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);
});

test("lldb starts only with the pack of the file's language", async () => {
  for (const [file, pack, name] of [
    ["main.c", RUST_PACK, "C/C++"],
    ["src/main.rs", CPP_PACK, "Rust"],
  ] as const) {
    setLanguagePacks([pack]);
    let connects = 0;
    const ed: DebugEditor = {
      breakpoints: () => ({}),
      activePath: () => file,
      openAt: async () => {},
      setDebugLine: () => {},
      appendOutput: async () => {},
    };
    const failed: string[] = [];
    const dbg = new Debugger(
      "/p",
      ed,
      () => {
        connects++;
        return fakeAdapter().transport;
      },
      () => {},
      (e) => void failed.push(e),
    );
    await dbg.start().catch((e) => failed.push(String(e)));
    expect(failed.join(), file).toContain(`needs the ${name} language pack`);
    expect(connects).toBe(0);
  }
  setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);
});

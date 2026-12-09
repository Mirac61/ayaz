import { settings } from "../core/settings";
import { extOf } from "../lang/registry";

export interface DebugIO {
  list(dir: string): Promise<{ name: string; dir: boolean }[]>;
  read(path: string): Promise<string>;
}

// One row per debuggable language, like lang/registry.ts: adding one is a row here and the command in app/dap.go.
export interface DebugAdapter {
  id: string; // what the "dap" stream is told; app/dap.go maps it to the adapter's command
  binary: string; // the program that has to be installed: the missing status and the install hint (editor/lsp.ts) name it
  adapterId: string; // `initialize`
  // What to debug for the file at this workspace-relative path: a path relative to the folder ("" is the folder itself).
  target(path: string): string;
  // Finds the program when target() alone can't: reads the workspace through io and returns the workspace-relative
  // path; a throw is shown to the user and starts nothing.
  resolve?(path: string, io: DebugIO): Promise<string>;
  // The arguments of the `launch` request, for the absolute path target() led to.
  launch(program: string, root: string): object;
  // The same for one test of that package; an adapter without it can't debug a single test.
  launchTest?(program: string, root: string, name: string): object;
}

export const goAdapter: DebugAdapter = {
  id: "go",
  binary: "dlv",
  adapterId: "go",
  target: (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""), // Delve debugs a package: the file's folder
  launch: (program, root) => ({ mode: "debug", program, cwd: root, console: "integratedTerminal" }),
  // Delve's "test" mode runs the package's tests; args are the test binary's flags. Go test names are word characters, so no regex escaping.
  launchTest: (program, _root, name) => ({
    mode: "test",
    program,
    cwd: program, // like `go test`: the test binary runs in its package folder, so testdata/ resolves
    args: ["-test.run", `^${name}$`, "-test.v"],
    console: "integratedTerminal",
  }),
};

export const pythonAdapter: DebugAdapter = {
  id: "python",
  binary: "debugpy",
  adapterId: "python",
  target: (path) => path,
  launch: (program, root) => ({ request: "launch", program, cwd: root, console: "integratedTerminal" }),
};

export const lldbAdapter: DebugAdapter = {
  id: "lldb",
  binary: "lldb-dap",
  adapterId: "lldb-dap",
  target: (path) => {
    const s = settings().debugProgram;
    if (s) {
      return s;
    }
    if (extOf(path) === "rs") {
      return "target/debug";
    }
    const base = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path;
    return base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  },
  launch: (program, root) => ({ request: "launch", program, cwd: root, console: "integratedTerminal" }),
};

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

// The built DLL of a project: <folder>/bin/Debug/<TargetFramework>/<AssemblyName>.dll
// Commented-out properties define nothing. Linear: an unclosed comment runs to the end.
function withoutComments(text: string): string {
  let out = "";
  let at = 0;
  for (let i = text.indexOf("<!--"); i >= 0; i = text.indexOf("<!--", at)) {
    out += text.slice(at, i);
    const end = text.indexOf("-->", i + 4);
    if (end < 0) {
      return out;
    }
    at = end + 3;
  }
  return out + text.slice(at);
}

export function dotnetDll(csproj: string, raw: string): string {
  const text = withoutComments(raw);
  const tag = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1].trim();
  const framework = tag("TargetFramework") || tag("TargetFrameworks")?.split(";")[0].trim();
  if (!framework) {
    throw new Error(`No TargetFramework in ${csproj}`);
  }
  const file = csproj.slice(csproj.lastIndexOf("/") + 1);
  const name = tag("AssemblyName") || file.replace(/\.csproj$/i, "");
  return join(dirOf(csproj), `bin/Debug/${framework}/${name}.dll`);
}

export const dotnetAdapter: DebugAdapter = {
  id: "coreclr",
  binary: "netcoredbg",
  adapterId: "coreclr",
  target: () => settings().debugProgram ?? "",
  async resolve(path, io) {
    const set = settings().debugProgram;
    if (set) {
      return set;
    }
    for (let dir = dirOf(path); ; dir = dirOf(dir)) {
      const csproj = (await io.list(dir).catch(() => [])).find((e) => !e.dir && /\.csproj$/i.test(e.name));
      if (csproj) {
        const full = join(dir, csproj.name);
        const dll = dotnetDll(full, await io.read(full));
        const bin = dirOf(dll);
        if (!(await io.list(bin).catch(() => [])).some((e) => e.name === dll.slice(dll.lastIndexOf("/") + 1))) {
          throw new Error(`${dll} doesn't exist: run dotnet build first`);
        }
        return dll;
      }
      if (!dir) {
        throw new Error(`No .csproj above ${path}`);
      }
    }
  },
  // shortcut: output goes to the debug console, no stdin; upgrade if netcoredbg's runInTerminal proves reliable
  launch: (program, root) => ({
    request: "launch",
    program,
    // the project folder, so ASP.NET finds appsettings.json and wwwroot
    cwd: program.includes("/bin/Debug/") ? program.slice(0, program.indexOf("/bin/Debug/")) : root,
    env: { ASPNETCORE_ENVIRONMENT: "Development", DOTNET_ENVIRONMENT: "Development" },
    stopAtEntry: false,
  }),
};

const byExt: Record<string, DebugAdapter> = {
  go: goAdapter,
  py: pythonAdapter,
  rs: lldbAdapter,
  c: lldbAdapter,
  h: lldbAdapter,
  cpp: lldbAdapter,
  cc: lldbAdapter,
  cxx: lldbAdapter,
  hpp: lldbAdapter,
  hxx: lldbAdapter,
  cs: dotnetAdapter,
  axaml: dotnetAdapter,
  xaml: dotnetAdapter,
  cshtml: dotnetAdapter,
  razor: dotnetAdapter,
};

// The adapter for the active file, and what it debugs (workspace-relative). Any other file (or none) debugs the folder's
// Go package, as before there was a table.
export function pickAdapter(path: string | null): { adapter: DebugAdapter; target: string } {
  const adapter = path ? byExt[extOf(path)] : undefined;
  return adapter ? { adapter, target: adapter.target(path!) } : { adapter: goAdapter, target: "" };
}

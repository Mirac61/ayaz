// launch.json in VS Code's format: parsing, merging, variables and the arguments of the `launch` request. No file access.

import { stripJsonc } from "../core/settings";
import { goAdapter, lldbAdapter, pythonAdapter, type DebugAdapter } from "./adapters";

export interface LaunchConfig {
  name: string;
  type: string;
  request: "launch" | "attach";
  preLaunchTask?: string;
  [key: string]: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// A bad entry is reported and left out; the others stay. `compounds`, `version` and `inputs` are ignored.
export function parseLaunch(text: string, source: string): { configs: LaunchConfig[]; errors: string[] } {
  let data: unknown;
  try {
    // VS Code writes and reads a byte order mark; JSON.parse does not take it
    data = JSON.parse(stripJsonc(text.replace(/^\uFEFF/, "")));
  } catch (e) {
    return { configs: [], errors: [`${source}: ${(e as Error).message}`] };
  }
  const list = isObject(data) ? data.configurations : undefined;
  if (!Array.isArray(list)) {
    return { configs: [], errors: [`${source}: "configurations" must be a list`] };
  }
  const configs: LaunchConfig[] = [];
  const errors: string[] = [];
  list.forEach((c: unknown, i) => {
    const where = `${source}: configuration ${i + 1}`;
    if (!isObject(c) || typeof c.name !== "string" || typeof c.type !== "string") {
      errors.push(`${where} needs a "name" and a "type"`);
    } else if (c.request !== "launch" && c.request !== "attach") {
      errors.push(`${where} ("${c.name}"): "request" must be "launch" or "attach"`);
    } else if (c.preLaunchTask !== undefined && typeof c.preLaunchTask !== "string") {
      errors.push(`${where} ("${c.name}"): "preLaunchTask" must be a task name`);
    } else if (configs.some((x) => x.name === c.name)) {
      errors.push(`${where}: the name "${c.name}" is used twice`);
    } else {
      configs.push(c as LaunchConfig);
    }
  });
  return { configs, errors };
}

// `first` (.ayaz/launch.json) wins over a config of the same name in `second` (.vscode/launch.json).
export function mergeConfigs(first: LaunchConfig[], second: LaunchConfig[]): LaunchConfig[] {
  return [...first, ...second.filter((s) => !first.some((f) => f.name === s.name))];
}

// shortcut: the VS Code extensions' type names are from memory; an unknown one is reported by the caller, not guessed
const byType: Record<string, DebugAdapter> = {
  go: goAdapter,
  python: pythonAdapter,
  debugpy: pythonAdapter,
  lldb: lldbAdapter,
  cppdbg: lldbAdapter,
  codelldb: lldbAdapter,
};

export function adapterForType(type: string): DebugAdapter | null {
  return Object.prototype.hasOwnProperty.call(byType, type) ? byType[type] : null;
}

// a drive or UNC path; elsewhere a backslash is part of a file name
export const isWindowsPath = (p: string) => /^([a-z]:|\\\\)/i.test(p);

// win: the workspace is a Windows one, so a backslash separates (also in \\pkg without a drive)
function dirname(p: string, win = isWindowsPath(p)) {
  const at = Math.max(p.lastIndexOf("/"), win ? p.lastIndexOf("\\") : -1);
  const dir = p.slice(0, at) || "/";
  // "C:" would mean the drive's current folder, not its root
  return /^[a-z]:$/i.test(dir) ? p.slice(0, at + 1) : dir;
}
// also a Windows drive or UNC path
const isAbsolute = (p: string) => /^([a-z]:[\\/]|[\\/])/i.test(p);

// Replaces the variables in every string of the config (a new object). `file` is workspace-relative.
// Any other ${…} throws, so nothing starts with a half-filled value.
export function substitute(config: LaunchConfig, at: { root: string; file?: string }): LaunchConfig {
  const value = (name: string, where: string) => {
    if (name === "workspaceFolder") {
      return at.root;
    }
    if (name !== "file" && name !== "fileDirname" && name !== "fileBasename") {
      throw new Error(`Unknown variable "\${${name}}" in "${where}"`);
    }
    if (!at.file) {
      throw new Error(`"\${${name}}" in "${where}" needs an open file`);
    }
    const abs = `${at.root}/${at.file}`;
    return name === "file"
      ? abs
      : name === "fileDirname"
        ? dirname(abs, isWindowsPath(at.root))
        : abs.slice(abs.lastIndexOf("/") + 1);
  };
  const walk = (v: unknown, where: string): unknown => {
    if (typeof v === "string") {
      return v.replace(/\$\{([^}]*)\}/g, (_, name: string) => value(name, where));
    }
    if (Array.isArray(v)) {
      return v.map((x, i) => walk(x, `${where}[${i}]`));
    }
    if (isObject(v)) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, where ? `${where}.${k}` : k)]));
    }
    return v;
  };
  return walk(config, "") as LaunchConfig;
}

// The KEY=value lines of an envFile. Comments, blank and broken lines are skipped; one pair of quotes around a value goes.
// shortcut: no variable expansion, multi-line values or comments after a value; use a dotenv parser if a project needs them
export function parseEnvFile(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w.]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) {
      env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
    }
  }
  return env;
}

// What Ayaz handles itself; every other field of a config goes to the debug adapter as it is.
const OWN = new Set(["name", "type", "request", "preLaunchTask", "postDebugTask", "program"]);

// The `launch` arguments: the adapter's defaults, overridden by the config's fields. A relative program is under root.
export function launchArgs(config: LaunchConfig, adapter: DebugAdapter, root: string): { program: string; args: object } {
  const raw = config.program;
  if (raw !== undefined && typeof raw !== "string") {
    throw new Error(`"program" of "${config.name}" must be a string`);
  }
  let program = !raw ? root : isAbsolute(raw) ? raw : `${root}/${raw}`;
  const rest = Object.fromEntries(Object.entries(config).filter(([k]) => !OWN.has(k)));
  // dlv dap has no "auto" (VS Code's usual value): a _test.go file means its package's tests
  if (adapter === goAdapter && rest.mode === "auto") {
    rest.mode = program.endsWith("_test.go") ? "test" : "debug";
  }
  // like `go test`: Delve builds the package folder (a file alone would miss the rest) and the tests run in it, so testdata/ resolves
  if (adapter === goAdapter && rest.mode === "test") {
    if (program.endsWith("_test.go")) {
      program = dirname(program, isWindowsPath(root));
    }
    rest.cwd ??= program.endsWith(".go") ? dirname(program, isWindowsPath(root)) : program;
  }
  const args: Record<string, unknown> = { ...adapter.launch(program, root), ...rest };
  // debugpy takes exactly one of program, module and code
  if (!raw && (rest.module !== undefined || rest.code !== undefined)) {
    delete args.program;
  }
  return { program, args };
}

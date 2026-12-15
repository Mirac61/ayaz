import { stripJsonc, type Settings } from "./settings";

// Tasks a project already has: package.json scripts, Makefile targets, Taskfile.yml tasks and .vscode/tasks.json, next to "tasks" in settings.json.
export interface ProjectTask {
  name: string;
  cmd: string;
}

// Plain "target: deps" lines. shortcut: no includes, pattern rules (%) or targets made by variables; upgrade when a Makefile needs them.
export function makeTargets(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split("\n")) {
    const m = /^([^\s#:=\t.][^:=#]*?)\s*:(?![=:])/.exec(line);
    if (!m) {
      continue;
    }
    for (const t of m[1].split(/\s+/)) {
      if (/^[\w][\w.-]*$/.test(t)) {
        out.add(t);
      }
    }
  }
  return [...out];
}

// The keys under the top-level "tasks:" of a Taskfile, two spaces in. shortcut: no tab indents or flow style.
export function taskfileTasks(text: string): string[] {
  const out: string[] = [];
  let inTasks = false;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) {
      inTasks = /^tasks:\s*(#.*)?$/.test(line);
    } else if (inTasks) {
      const m = /^ {2}([\w][\w:.-]*):/.exec(line);
      if (m) {
        out.push(m[1]);
      }
    }
  }
  return out;
}

const SAFE_ARG = /^[A-Za-z0-9_./:=@%+-]+$/;
const OTHER_VAR = /\$\{(?!workspaceFolder\})/;
const ENV_NAME = /^[A-Za-z_]\w*$/;
const quoteSingle = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
export const quoteArg = (s: string) => (SAFE_ARG.test(s) ? s : quoteSingle(s));
const subWs = (s: string) => s.replace(/\$\{workspaceFolder\}/g, ".");

// shortcut: shell and process tasks only; platform overrides, problem matchers, dependsOn and ${command:…} are ignored
export function vscodeTasks(text: string): ProjectTask[] {
  let data: unknown;
  try {
    data = JSON.parse(stripJsonc(text.replace(/^\uFEFF/, "")));
  } catch {
    return [];
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return [];
  }
  const list = (data as { tasks?: unknown }).tasks;
  if (!Array.isArray(list)) {
    return [];
  }
  const out: ProjectTask[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue;
    }
    const { label: rawLabel, type, command, args, options } = raw as Record<string, unknown>;
    const label = typeof rawLabel === "string" ? subWs(rawLabel).replace(/\s+/g, " ").trim() : "";
    if (!label || OTHER_VAR.test(label) || typeof command !== "string" || !command.trim()) {
      continue;
    }
    if (type !== undefined && type !== "shell" && type !== "process") {
      continue;
    }
    if (OTHER_VAR.test(command)) {
      continue;
    }
    if (args !== undefined && (!Array.isArray(args) || !args.every((a): a is string => typeof a === "string"))) {
      continue;
    }
    const argList = (args as string[] | undefined) ?? [];
    if (argList.some((a) => OTHER_VAR.test(a))) {
      continue;
    }
    if (options !== undefined && (!options || typeof options !== "object" || Array.isArray(options))) {
      continue;
    }
    const { cwd: rawCwd, env: rawEnv } = (options as Record<string, unknown> | undefined) ?? {};
    if (rawCwd !== undefined && (typeof rawCwd !== "string" || OTHER_VAR.test(rawCwd))) {
      continue;
    }
    if (rawEnv !== undefined && (!rawEnv || typeof rawEnv !== "object" || Array.isArray(rawEnv))) {
      continue;
    }
    const envList: [string, string][] = [];
    if (rawEnv) {
      let badEnv = false;
      for (const [k, v] of Object.entries(rawEnv)) {
        if (!ENV_NAME.test(k) || typeof v !== "string" || OTHER_VAR.test(v)) {
          badEnv = true;
          break;
        }
        envList.push([k, v]);
      }
      if (badEnv) {
        continue;
      }
    }
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    const relCwd = typeof rawCwd === "string" ? subWs(rawCwd).replace(/^(?:\.\/+)+/, "") : "";
    const cwd = relCwd.startsWith("-") ? `./${relCwd}` : relCwd;
    const cdPrefix = cwd && cwd !== "." ? `cd ${quoteSingle(cwd)} && ` : "";
    // the task runs after the cd, so ${workspaceFolder} in the command, arguments and env is the way back up to the root
    const segs = cdPrefix ? cwd.split("/").filter((p) => p && p !== ".") : [];
    const usesRoot = [command, ...argList, ...envList.map(([, v]) => v)].some((v) => v.includes("${workspaceFolder}"));
    if (usesRoot && (cwd.startsWith("/") || segs.includes(".."))) {
      continue;
    }
    const root = segs.map(() => "..").join("/") || ".";
    const ws = (v: string) => v.replace(/\$\{workspaceFolder\}/g, root);
    const base = type === "process" ? quoteArg(ws(command)) : ws(command);
    const fullCmd = argList.length ? `${base} ${argList.map((a) => quoteArg(ws(a))).join(" ")}` : base;
    // exported first, in a subshell: a prefix assignment would not reach $VAR in the command or what follows a ; or &&
    const exported = envList.map(([k, v]) => `${k}=${quoteSingle(ws(v))}`).join(" ");
    const body = exported ? `(export ${exported}; ${fullCmd})` : fullCmd;
    out.push({ name: label, cmd: `${cdPrefix}${body}` });
  }
  return out;
}

// shortcut: C# projects only, F# and VB need their own rows
export function slnProjects(text: string): string[] {
  const out: string[] = [];
  for (const re of [/^\s*Project\("[^"]*"\)\s*=\s*"[^"]*",\s*"([^"]+)"/gm, /<Project\s+Path="([^"]+)"/g]) {
    for (const m of text.matchAll(re)) {
      const path = m[1].replace(/\\/g, "/");
      if (/\.csproj$/i.test(path)) {
        out.push(path);
      }
    }
  }
  return out;
}

// shortcut: guessed from the name, upgrade by reading IsTestProject
const isTestProject = (csproj: string) => /tests?$/i.test(csproj.slice(csproj.lastIndexOf("/") + 1).replace(/\.csproj$/i, ""));

export async function dotnetTasks(rootFiles: string[], read: (name: string) => Promise<string>): Promise<ProjectTask[]> {
  const sln = rootFiles.filter((n) => /\.slnx?$/i.test(n)).sort()[0];
  if (sln) {
    const s = quoteArg(sln);
    const tasks = [
      { name: "dotnet build", cmd: `dotnet build ${s}` },
      { name: "dotnet test", cmd: `dotnet test ${s}` },
    ];
    const projects = slnProjects(await read(sln).catch(() => "")).filter((p) => !isTestProject(p));
    for (const verb of ["run", "watch"]) {
      for (const p of projects) {
        const name = p.slice(p.lastIndexOf("/") + 1).replace(/\.csproj$/i, "");
        tasks.push({ name: `dotnet ${verb} ${name}`, cmd: `dotnet ${verb} --project ${quoteArg(p)}` });
      }
    }
    return tasks;
  }
  const csprojs = rootFiles.filter((n) => /\.csproj$/i.test(n));
  return csprojs.length === 1 ? ["build", "run", "watch", "test"].map((v) => ({ name: `dotnet ${v}`, cmd: `dotnet ${v}` })) : [];
}

// The project's lockfile says which manager runs its scripts; without one, settings.json's does.
const LOCKFILES = {
  "pnpm-lock.yaml": "pnpm",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "package-lock.json": "npm",
  "yarn.lock": "yarn",
};

function packageTasks(text: string, names: Set<string>, fallback: string): ProjectTask[] {
  let scripts: object;
  try {
    scripts = JSON.parse(text)?.scripts ?? {};
  } catch {
    return []; // a broken package.json has no scripts to offer
  }
  const pm = Object.entries(LOCKFILES).find(([file]) => names.has(file))?.[1] ?? fallback;
  return Object.keys(scripts).map((s) => ({ name: `${pm} run ${s}`, cmd: `${pm} run ${quoteArg(s)}` }));
}

const MAKEFILES = ["Makefile", "makefile", "GNUmakefile"];
const TASKFILES = ["Taskfile.yml", "Taskfile.yaml"];

// settings.json's tasks first, then package.json's, the Makefile's, the Taskfile's and .vscode/tasks.json. Unreadable files add nothing.
export async function projectTasks(
  list: () => Promise<{ name: string; dir: boolean }[]>,
  read: (name: string) => Promise<string>,
  own: Record<string, string>,
  packageManager: Settings["packageManager"] = "npm",
): Promise<ProjectTask[]> {
  const tasks = Object.entries(own).map(([name, cmd]) => ({ name, cmd }));
  const entries = await list().catch(() => []);
  const names = new Set(entries.filter((e) => !e.dir).map((e) => e.name));
  const make = MAKEFILES.find((n) => names.has(n)),
    task = TASKFILES.find((n) => names.has(n));
  if (names.has("package.json")) {
    tasks.push(...packageTasks(await read("package.json").catch(() => ""), names, packageManager));
  }
  if (make) {
    for (const t of makeTargets(await read(make).catch(() => ""))) {
      tasks.push({ name: `make ${t}`, cmd: `make ${t}` });
    }
  }
  if (task) {
    for (const t of taskfileTasks(await read(task).catch(() => ""))) {
      tasks.push({ name: `task ${t}`, cmd: `task ${t}` });
    }
  }
  tasks.push(...(await dotnetTasks([...names], read)));
  const seen = new Set(tasks.map((t) => t.name));
  // Without a .vscode folder the read would only fail (a 422 in the server build on every call).
  const vscode = entries.some((e) => e.dir && e.name === ".vscode") ? await read(".vscode/tasks.json").catch(() => "") : "";
  for (const t of vscodeTasks(vscode)) {
    if (!seen.has(t.name)) {
      seen.add(t.name);
      tasks.push(t);
    }
  }
  return tasks;
}

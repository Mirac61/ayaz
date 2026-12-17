// Tasks (M52): named commands from settings.json, run in a terminal split. What they print is read for problems.

import type { Loc } from "./quickfix";

// A path ends in a file extension, so URLs with ports and clock times don't count. A prefix like "vet: " may come first.
// Supports Windows drive letters (e.g. C:\path\to\file.go) and backslashes.
const PATH = String.raw`(?:^|\s)((?:[a-zA-Z]:[\\/])?[^\s:()]*[\w-]\.[A-Za-z0-9]+)`;
const colon = new RegExp(PATH + String.raw`:(\d+)(?::(\d+))?(?::| -)\s*(.*)$`); // Go, gcc/clang, tsc --pretty
const paren = new RegExp(PATH + String.raw`\((\d+),(\d+)\):\s*(.*)$`); // tsc

// Where a run started, so the paths it prints resolve: `bare` is the folder a Go test binary ran in (a runtime failure
// names only its file), `cwd` the folder a JavaScript runner changed into before it printed its output, `mod` the folder
// of the Go module that `go test -C` ran in (its paths that name a file are relative to it).
export interface ProblemBase {
  bare?: string;
  cwd?: string;
  mod?: string;
}

// The locations in a task's output: `file:line:col: text`, `file:line: text` and tsc's `file(line,col): text`.
// Paths inside root become workspace-relative; columns turn 0-based like the rest of the quickfix list.
export function parseProblems(output: string, root: string, base: ProblemBase = {}): Loc[] {
  const normRoot = root.replace(/\\/g, "/").replace(/\/$/, "");
  const out: Loc[] = [];
  const seen = new Set<string>();
  // make -C and recursive makes report paths relative to the folder named in "Entering directory"
  let dir = "";
  for (const raw of output.split(/\r?\n/)) {
    const entering = /Entering directory [`'](.+)'/.exec(raw);
    if (entering) {
      const abs = entering[1].replace(/\\/g, "/").replace(/\/$/, "");
      dir = normRoot && abs.toLowerCase().startsWith(normRoot.toLowerCase() + "/") ? abs.slice(normRoot.length + 1) : "";
      continue;
    }
    const m = colon.exec(raw) ?? paren.exec(raw);
    if (!m) {
      continue;
    }
    const rawPath = m[1].replace(/\\/g, "/");
    const dotSlash = rawPath.startsWith("./");
    let path = rawPath.replace(/^\.\//, "");
    const absolute = /^([a-zA-Z]:)?\//.test(path); // named from the root already, not from a runner's folder
    if (dir && !/^([a-zA-Z]:)?\//.test(path)) {
      path = `${dir}/${path}`;
    }
    if (normRoot && path.toLowerCase().startsWith(normRoot.toLowerCase() + "/")) {
      path = path.slice(normRoot.length + 1);
    }
    // A test that fails at runtime prints only the file name (`git_test.go:12`), because the test binary runs in the
    // package folder. Prefix the folder the run started in; paths with a slash are already relative to the workspace.
    let inWorkspace = false;
    if (base.bare && !path.includes("/") && !(base.mod && dotSlash)) {
      path = `${base.bare}/${path}`;
      inWorkspace = true;
    }
    // `go test -C <module>` prints the paths of a broken build relative to the module, so the module folder comes
    // first. Files in the module root keep `./` (`./p_test.go:4:9`), while a runtime failure names only its file
    // (`p_test.go:6`), which stays unresolved when the package folder is unknown.
    if (base.mod && (path.includes("/") || dotSlash) && !absolute && !inWorkspace) {
      path = `${base.mod}/${path}`;
    }
    // A JavaScript runner prints from the folder it changed into (`src/a.test.ts`), so that folder comes first unless
    // the path already names it.
    if (base.cwd && !absolute && path !== base.cwd && !path.startsWith(base.cwd + "/")) {
      path = `${base.cwd}/${path}`;
    }
    // MSBuild appends the project, "... [/root/Web/Web.csproj]", and repeats every error in its summary
    const msg = m[4].trim();
    const open = msg.lastIndexOf("[");
    const text = open >= 0 && msg.endsWith(".csproj]") ? msg.slice(0, open).trim() : msg;
    const loc = { path, line: Number(m[2]), col: m[3] ? Number(m[3]) - 1 : 0, len: 0, text };
    const key = `${loc.path}\0${loc.line}\0${loc.col}\0${loc.text}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(loc);
    }
  }
  return out;
}

// Fills ${file}, ${dir} and ${line} of a task for the active file: its workspace-relative path, its folder ("." in the
// root) and the 1-based cursor line. Any other ${...} stays (${HOME} is shell syntax). Null when the task needs a file
// and none is open.
// Values are escaped for the quotes the placeholder sits in, so a path stays literal in `cat ${file}`, `'${file}'`
// and `"${file}"` alike. Where the scan can't tell the quoting (after $(, `, <<, $', ${x:-..}, any unquoted # since
// it may start a comment, or with unbalanced quotes) a ${file} or ${dir} throws instead of guessing.
// shortcut: POSIX sh/bash/zsh quoting only; commands that re-parse their argument (sh -c "…${file}", eval, ssh) and
// Windows shells are not covered
const UNMODELLED = /\$\(|`|<<|\$'|\$\{(?![A-Za-z_]\w*\})|#/y;
export const escape = {
  none: (s: string) => `'${s.replace(/'/g, "'\\''")}'`,
  single: (s: string) => s.replace(/'/g, "'\\''"),
  double: (s: string) => s.replace(/[$`"\\]/g, "\\$&"),
};
// An argv as one shell line (a debug adapter's runInTerminal): plain words stay readable, the rest is single-quoted.
export const shellLine = (args: string[]) => args.map((a) => (/^[\w./-]+$/.test(a) ? a : escape.none(a))).join(" ");

export function expandTask(cmd: string, at: { file?: string; line?: number; name?: string }): string | null {
  // ${name} (a test's name) counts only when the caller has one
  const keys = at.name === undefined ? "file|dir|line" : "file|dir|line|name";
  if (!new RegExp(String.raw`\$\{(${keys})\}`).test(cmd)) {
    return cmd;
  }
  if (at.file === undefined) {
    return null;
  }
  const { file } = at,
    slash = file.lastIndexOf("/");
  const vals = { file, dir: slash < 0 ? "." : file.slice(0, slash), line: String(at.line ?? 1), name: at.name ?? "" };
  const ph = new RegExp(String.raw`\$\{(${keys})\}`, "y");
  let out = "",
    ctx: keyof typeof escape = "none",
    unmodelled = "",
    path = false;
  for (let i = 0; i < cmd.length;) {
    ph.lastIndex = i;
    const m = ph.exec(cmd);
    if (m) {
      const k = m[1] as keyof typeof vals;
      if (k !== "line" && unmodelled) {
        throw new Error(`\${${k}} can't follow ${unmodelled.trim()} in a task, put it outside`);
      }
      path ||= k !== "line";
      out += k === "line" ? vals.line : escape[ctx](vals[k]);
      i = ph.lastIndex;
      continue;
    }
    UNMODELLED.lastIndex = i;
    const u = ctx === "single" ? null : UNMODELLED.exec(cmd);
    if (u && (ctx === "none" || u[0] === "$(" || u[0] === "`" || u[0].startsWith("${"))) {
      unmodelled ||= u[0];
    }
    const c = cmd[i];
    if (c === "\\" && ctx !== "single") {
      out += cmd.slice(i, i + 2); // an escaped character stays as written
      i += 2;
      continue;
    }
    if (c === "'" && ctx !== "double") {
      ctx = ctx === "single" ? "none" : "single";
    } else if (c === '"' && ctx !== "single") {
      ctx = ctx === "double" ? "none" : "double";
    }
    out += c;
    i++;
  }
  if (path && ctx !== "none") {
    throw new Error("A task with ${file} or ${dir} needs balanced quotes");
  }
  return out;
}

// parseWatcherProblems parses problem locations from long-running watcher output (typst watch, tectonic loops, etc.).
// It extracts problems from the latest compilation cycle and returns an empty list if the latest compile succeeded.
export function parseWatcherProblems(output: string, root: string, base: ProblemBase = {}): Loc[] {
  // 1. Typst watch: cycles start with "compiling ..." or "[..:..:..] compiling ..."
  const typstIdx = Math.max(output.lastIndexOf("compiling ..."), output.lastIndexOf("compiling"));
  if (typstIdx !== -1) {
    const after = output.slice(typstIdx);
    if (after.includes("compiled successfully")) {
      return [];
    }
    return parseProblems(after, root, base);
  }

  // 2. Explicit loop delimiters (e.g. LaTeX watcher in docBuild)
  const markerIdx = output.lastIndexOf("--- compiling ---");
  if (markerIdx !== -1) {
    const after = output.slice(markerIdx);
    if (after.includes("--- success ---")) {
      return [];
    }
    return parseProblems(after, root, base);
  }

  // 3. TypeScript watch mode (tsc --watch)
  const tscWatchIdx = Math.max(
    output.lastIndexOf("Starting compilation in watch mode..."),
    output.lastIndexOf("Starting incremental compilation..."),
    output.lastIndexOf("File change detected."),
  );
  if (tscWatchIdx !== -1) {
    const after = output.slice(tscWatchIdx);
    if (after.includes("Found 0 errors")) {
      return [];
    }
    return parseProblems(after, root, base);
  }

  return parseProblems(output, root, base);
}

// What a debug adapter's runInTerminal asks for, as the terminal takes it.
export function runInTerminalOptions({ args, cwd, env }: { args: string[]; cwd?: string; env?: Record<string, string | null> }) {
  return { cmd: shellLine(args), dir: cwd, env };
}

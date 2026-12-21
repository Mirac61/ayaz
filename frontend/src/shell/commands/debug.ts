// The debugger (M48, M70): breakpoints, starting, stepping, stopping and the variables of the stopped program.
import { notFound } from "../../core/buffers";
import { settings } from "../../core/settings";
import type { Command } from "../../core/commands";
import { expandTask, parseProblems } from "../../core/tasks";
import { pickAdapter } from "../../debug/adapters";
import {
  adapterForType,
  isWindowsPath,
  mergeConfigs,
  parseEnvFile,
  parseLaunch,
  substitute,
  type LaunchConfig,
} from "../../debug/launchConfig";
import { loadLast, saveLast } from "../../debug/launchStore";
import { formatBreakpointPrompt, parseBreakpointPrompt } from "../../editor/breakpoints";
import { lines, type Row } from "../../debug/variables";
import { installHint } from "../../editor/lsp";
import type { Item, PickerSource } from "../Picker";
import { cursorTest } from "./tests";
import { errText, type Ctx } from "./context";

// The configurations of .ayaz/launch.json and .vscode/launch.json, the former winning. A missing file is fine.
export async function loadLaunchConfigs(c: Ctx): Promise<LaunchConfig[]> {
  const [own, vscode] = await Promise.all(
    [".ayaz/launch.json", ".vscode/launch.json"].map(async (path) => {
      try {
        const { configs, errors } = parseLaunch((await c.files.readText(path)).content, path);
        errors.forEach((e) => c.say(e));
        return configs;
      } catch (e) {
        if (!notFound(errText(e))) {
          c.say(`${path}: ${errText(e)}`);
        }
        return [];
      }
    }),
  );
  return mergeConfigs(own, vscode);
}

// The variables of the configuration's envFile, which must be a file of the folder. Its values appear in no message.
async function readEnvFile(
  c: Ctx,
  { name, type, request, envFile }: LaunchConfig,
  file: string | undefined,
): Promise<Record<string, string>> {
  if (typeof envFile !== "string") {
    throw new Error(`"envFile" of "${name}" must be a string`);
  }
  const root = c.ws.root;
  const at = { root, file };
  const path = substitute({ name, type, request, envFile }, at).envFile as string;
  // ${workspaceFolder}\\debug.env: Windows takes either separator
  const slashes = (p: string) => (isWindowsPath(root) ? p.replace(/\\/g, "/") : p);
  const rel = slashes(path).startsWith(`${slashes(root)}/`) ? slashes(path).slice(root.length + 1) : path;
  // also a Windows drive or backslash path: ReadText would take any absolute path to the library folders
  if (/^([a-z]:|[\\/])/i.test(rel) || rel.split(/[\\/]/).includes("..")) {
    throw new Error(`envFile is outside the folder: ${path}`);
  }
  try {
    return parseEnvFile((await c.files.readText(rel)).content);
  } catch (e) {
    throw new Error(`Can't read envFile ${path}: ${errText(e)}`);
  }
}

// Runs the configuration's preLaunchTask as its own process (a terminal split gives no exit code) and says whether to
// go on. Its output goes to debug://output, its file:line lines to the quickfix list when it fails.
async function preLaunch(c: Ctx, name: string, at: { file?: string; line?: number }): Promise<boolean> {
  const task = (await c.tasks()).find((t) => t.name === name);
  if (!task) {
    c.fail(`preLaunchTask "${name}" is not a task (settings.json tasks, Makefile, Taskfile.yml, .vscode/tasks.json)`);
    return false;
  }
  let cmd: string | null;
  try {
    cmd = expandTask(task.cmd, at);
  } catch (e) {
    c.fail(`Task "${name}": ${errText(e)}`);
    return false;
  }
  if (cmd === null) {
    c.fail(`Task "${name}" needs an open file`);
    return false;
  }
  c.say(`preLaunchTask "${name}": ${cmd}`);
  const res = await c.files.runCommand(cmd);
  if (c.dbg.disposed) {
    return false;
  }
  // the next debugger output must not stick to the last line
  await c.ed.appendOutput(res.output && !res.output.endsWith("\n") ? `${res.output}\n` : res.output);
  if (res.code === 0 && !res.timedOut) {
    return true;
  }
  c.qf.set(`preLaunchTask ${name}`, parseProblems(res.output, c.ws.root), false, false);
  c.fail(`preLaunchTask "${name}" ${res.timedOut ? "timed out" : `failed (exit ${res.code})`}`);
  return false;
}

export function debugCommands(c: Ctx): Command[] {
  // The variables as a list: Enter opens a variable that has something below it (the list comes back with it open),
  // on any other it says its whole value. Typing filters.
  const variables = (rows: Row[], start = 0): PickerSource => {
    const shown = lines(rows),
      byItem = new WeakMap<Item, Row>();
    const items = shown.map((l): Item => {
      const hint = l.row.isWatch ? (l.row.ref > 0 ? `${l.hint} · Enter to open` : `${l.hint} · Enter to remove`) : l.hint;
      const item = { label: l.label, hint };
      byItem.set(item, l.row);
      return item;
    });
    return {
      title: "Variables of the stopped program",
      start,
      query: async (q) => items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())),
      pick(item) {
        const row = byItem.get(item);
        if (!row) {
          return;
        }
        if (row.isWatchScope) {
          return;
        }
        if (row.isWatch && row.ref <= 0) {
          c.dbg.removeWatch(row.name);
          c.say(`Removed watch: ${row.name}`);
          void c.dbg.variables().then(
            (newRows) => (newRows ? c.setPicker(variables(newRows)) : null),
            (e) => c.fail(errText(e)),
          );
          return;
        }
        if (row.ref <= 0) {
          return c.say(`${row.name} = ${row.value}`);
        }
        void c.dbg.toggleRow(row).then(
          () =>
            c.setPicker(
              variables(
                rows,
                shown.findIndex((l) => l.row === row),
              ),
            ),
          (e) => c.fail(errText(e)),
        );
      },
    };
  };

  // The adapter ending before it launched usually means the debugger isn't installed; the stream's "missing" status said so too.
  const startFailed = (e: unknown, binary = "dlv") => {
    const text = errText(e);
    c.fail(text.includes("ended") ? `${text}. Is ${binary} installed? ${installHint(binary)}` : text);
  };

  const startFile = () => {
    const { adapter } = pickAdapter(c.ed.activePath());
    return c.dbg.start().catch((e) => startFailed(e, adapter.binary));
  };
  // what was open when the start was asked for: reading envFile and building take time, and the user moves on
  const context = () => {
    const path = c.ed.current()?.path;
    return {
      file: c.ed.activePath() ?? undefined,
      task: { file: path && !path.startsWith("/") ? path : undefined, line: c.ed.cursorLine() ?? undefined },
    };
  };
  const launchNow = (config: LaunchConfig, { file }: ReturnType<typeof context>) => {
    const start = (fileEnv?: Record<string, string>) =>
      c.dbg.start({ config, fileEnv, file: file ?? null }).catch((e) => startFailed(e, adapterForType(config.type)?.binary));
    return config.envFile === undefined ? start() : readEnvFile(c, config, file).then(start, (e) => c.fail(errText(e)));
  };
  // a second <Space>dd while the build runs must not start another one
  let building = false;
  const startConfig = (config: LaunchConfig) => {
    const at = context();
    // while debugging, launchNow says "Already debugging" without building first
    if (config.preLaunchTask === undefined || c.dbg.status !== "idle") {
      return launchNow(config, at);
    }
    if (building) {
      return c.say("preLaunchTask is still running");
    }
    building = true;
    return preLaunch(c, config.preLaunchTask, at.task)
      .finally(() => (building = false))
      .then(
        (ok) => (ok ? launchNow(config, at) : undefined),
        (e) => (c.dbg.disposed ? undefined : c.fail(errText(e))),
      );
  };
  // The configuration chosen last in this folder, while it still exists; otherwise the active file.
  const startLast = () => {
    const last = loadLast(c.ws.root);
    if (last === null) {
      return startFile();
    }
    return loadLaunchConfigs(c).then((configs) => {
      const config = configs.find((x) => x.name === last);
      return config ? startConfig(config) : startFile();
    });
  };

  return [
    {
      id: "debug.toggleBreakpoint",
      title: "Toggle breakpoint on this line (<Space>db)",
      run() {
        const on = c.ed.toggleBreakpoint();
        if (on === null) {
          return c.fail("No editor here to put a breakpoint in");
        }
        c.say(on ? "Breakpoint set" : "Breakpoint removed");
        const path = c.ed.current()?.path;
        if (path) {
          c.dbg.breakpointsChanged(path, c.ed.breakpoints()[path] ?? []);
        } // a running session learns of it
      },
    },
    {
      id: "debug.conditionalBreakpoint",
      title: "Edit conditional breakpoint (<Space>dB)",
      run() {
        const cur = c.ed.getBreakpoint();
        const initial = cur ? formatBreakpointPrompt(cur) : "";
        c.prompt(
          "Breakpoint condition (plain text = condition, log: text = logpoint, hits: 5 = hit count)",
          initial,
          async (text) => {
            const parsed = parseBreakpointPrompt(text);
            const bp = c.ed.setBreakpoint(parsed);
            if (!bp) {
              return c.fail("No editor here to put a breakpoint in");
            }
            const kind = bp.logMessage ? "Logpoint" : bp.condition || bp.hitCondition ? "Conditional breakpoint" : "Breakpoint";
            c.say(`${kind} set on line ${bp.line}`);
            const path = c.ed.current()?.path;
            if (path) {
              c.dbg.breakpointsChanged(path, c.ed.breakpoints()[path] ?? []);
            }
          },
        );
      },
    },
    {
      id: "debug.start",
      title: "Debug: the chosen configuration or the active file (<Space>dd)",
      run: startLast,
    },
    {
      id: "debug.configs",
      title: "Debug: choose a launch configuration (<Space>dD)",
      run: () =>
        loadLaunchConfigs(c).then((configs) => {
          if (!configs.length) {
            return c.say("No launch configurations (.ayaz/launch.json or .vscode/launch.json)");
          }
          const items = configs.map((x): Item => ({ label: x.name, hint: `${x.type} · ${x.request}` }));
          c.setPicker({
            title: "Launch configurations",
            query: async (q) => items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())),
            pick(item) {
              const config = configs.find((x) => x.name === item.label);
              if (config) {
                saveLast(c.ws.root, config.name);
                void startConfig(config);
              }
            },
          });
        }),
    },
    {
      id: "debug.test",
      title: "Debug the test at the cursor (<Space>rd)",
      run: async () => {
        const at = cursorTest(c);
        // pickAdapter falls back to Go for any file, so look at the extension
        if (!(at ?? c.ed.current())?.path.endsWith(".go")) {
          return c.fail("Debugging a test works for Go files only");
        }
        if (!at) {
          return c.fail("Debugging a test works for files in the workspace only"); // outside the folder or a head:// view
        }
        if (!at.name) {
          return c.fail("No test at the cursor");
        }
        // Delve builds the package from disk: an unsaved test isn't there yet and breakpoints would sit on old lines
        const dir = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
        if (c.ed.buffers.dirty().some((b) => b.path.endsWith(".go") && dir(b.path) === dir(at.path))) {
          if (!settings().saveBeforeRun) {
            return c.fail("Unsaved changes in this package: :wa saves them");
          }
          try {
            await c.ed.buffers.saveDirty();
          } catch (e) {
            return c.fail(`Test not started: ${errText(e)}`);
          }
          c.ed.emit();
          // the debugger takes the package of the file that is active now
          if (c.ed.activePath() !== at.path) {
            return c.fail("Test not started: another file was opened while saving");
          }
        }
        return c.dbg.start({ test: at.name }).catch((e) => startFailed(e));
      },
    },
    {
      id: "debug.continue",
      title: "Debug: continue, or start (F5, <Space>dc)",
      run: () => {
        if (c.dbg.status === "idle") {
          return startLast();
        }
        return c.dbg.step("continue");
      },
    },
    { id: "debug.next", title: "Debug: step over (F10, <Space>dn)", run: () => void c.dbg.step("next") },
    { id: "debug.stepIn", title: "Debug: step into (F11, <Space>ds)", run: () => void c.dbg.step("stepIn") },
    { id: "debug.stepOut", title: "Debug: step out (Shift+F11, <Space>do)", run: () => void c.dbg.step("stepOut") },
    {
      id: "debug.callstack",
      title: "Debug: call stack (<Space>dk)",
      run() {
        if (c.dbg.status !== "paused") {
          return c.say(c.dbg.status === "idle" ? "Not debugging: <Space>dd starts" : "The program isn't stopped");
        }
        const frames = c.dbg.frames;
        if (!frames.length) {
          return c.say("No call stack frames available");
        }
        const items = frames.map((f, i): Item => {
          const loc = f.source?.path ? `${c.dbg.relative(f.source.path)}:${f.line}` : `line ${f.line}`;
          const activeMark = f.id === c.dbg.activeFrameId ? "▶ " : "";
          return {
            label: `${activeMark}${f.name || `frame #${i}`}`,
            hint: loc,
          };
        });
        c.setPicker({
          title: "Call stack",
          query: async (q) =>
            items.filter(
              (item) =>
                item.label.toLowerCase().includes(q.toLowerCase()) ||
                (item.hint && item.hint.toLowerCase().includes(q.toLowerCase())),
            ),
          pick(item) {
            const idx = items.indexOf(item);
            if (idx < 0) {
              return;
            }
            const frame = frames[idx];
            c.dbg.selectFrame(frame.id);
            if (frame.source?.path) {
              const rel = c.dbg.relative(frame.source.path);
              void c.ed.openAt(rel, frame.line, frame.column || 0).then(() => {
                c.ed.setDebugLine(rel, frame.line);
              });
              c.say(`Jumped to frame ${frame.name} (${rel}:${frame.line})`);
            } else {
              c.say(`Frame ${frame.name} has no source location`);
            }
          },
        });
      },
    },
    {
      id: "debug.variables",
      title: "Debug: variables of the stopped program (<Space>dv)",
      run: () =>
        void c.dbg.variables().then(
          (rows) => (rows ? c.setPicker(variables(rows)) : c.say("The program isn't stopped")),
          (e) => c.fail(errText(e)),
        ),
    },
    {
      id: "debug.addWatch",
      title: "Debug: add watch expression (<Space>dw)",
      run() {
        c.prompt("Add watch expression", "", async (expr) => {
          const trimmed = expr.trim();
          if (!trimmed) {
            return;
          }
          c.dbg.addWatch(trimmed);
          c.say(`Watch expression added: ${trimmed}`);
          if (c.dbg.status === "paused") {
            void c.dbg.variables().then(
              (rows) => (rows ? c.setPicker(variables(rows)) : null),
              (e) => c.fail(errText(e)),
            );
          }
        });
      },
    },
    {
      id: "debug.evaluate",
      title: "Debug: evaluate expression at cursor (<Space>de)",
      run() {
        const cur = c.ed.current();
        if (!cur) {
          return c.fail("No editor here to evaluate");
        }
        const v = c.ed.activeView();
        let word = "";
        if (v) {
          const sel = v.state.selection.main;
          if (!sel.empty) {
            word = v.state.sliceDoc(sel.from, sel.to);
          } else {
            const w = v.state.wordAt(sel.head);
            if (w) {
              word = v.state.sliceDoc(w.from, w.to);
            }
          }
        }
        word = word.trim();
        if (!word) {
          return c.say("No word under cursor to evaluate");
        }
        void c.dbg.evaluate(word, "hover").then(
          (res) => c.say(`${word} = ${res.result}`),
          (e) => c.fail(errText(e)),
        );
      },
    },
    { id: "debug.stop", title: "Debug: stop (<Space>dq)", run: () => void c.dbg.stop() },
    { id: "debug.output", title: "Debug: show the program's output (<Space>dl)", run: () => void c.ed.showOutput() },
  ];
}

import type { Breakpoint } from "../editor/breakpoints";
import { pickAdapter, type DebugIO } from "../debug/adapters";
import { DapClient, type RunInTerminalArgs, type Transport } from "../debug/dap";
import { extOf } from "../lang/ext";
import { packDebugger } from "../lang/packs";
import { adapterForType, launchArgs, substitute, type LaunchConfig } from "../debug/launchConfig";
import { DebugSession, type DebugState, type Step } from "../debug/session";
import { scopeRow, toggle, type Row } from "../debug/variables";

// The debugger as the workbench uses it: one session at a time, its stops shown in the editor, its output in a
// buffer, its state in the status line. The editor is behind a small interface so this runs in tests.
export interface DebugEditor {
  breakpoints(): Record<string, (number | Breakpoint)[]>;
  // The workspace-relative path of the file in the active editor, null if there is none (or it is outside the folder).
  activePath(): string | null;
  openAt(path: string, line: number, col: number): Promise<void>;
  setDebugLine(path: string | null, line?: number): void;
  appendOutput(text: string): Promise<void>;
  runInTerminal?(args: RunInTerminalArgs): Promise<{ processId?: number; shellProcessId?: number } | void>;
}

export type DebugStatus = "idle" | DebugState;

// These are only debugged with their language pack.
const PACKED: Record<string, string> = { python: "Python", lldb: "Rust or C/C++", coreclr: "C#" };

function requirePack(adapter: string, file?: string) {
  // one adapter for both: the file says which of them it is
  const name = adapter === "lldb" && file !== undefined ? (extOf(file) === "rs" ? "Rust" : "C/C++") : PACKED[adapter];
  // only lldb has two packs; netcoredbg also starts from markup files, which the C# pack does not serve
  const ext = adapter === "lldb" && file !== undefined ? extOf(file) : undefined;
  if (name && !packDebugger(adapter, ext)) {
    throw new Error(`Debugging ${name} needs the ${name} language pack (Settings → Languages)`);
  }
}

export class Debugger {
  private session: DebugSession | null = null;
  private watches: string[] = [];
  // set once the workbench is gone: a build that ends after that must neither start nor say anything
  disposed = false;

  constructor(
    private root: string,
    private ed: DebugEditor,
    private connect: (adapter: string) => Transport,
    private onStatus: (s: DebugStatus) => void,
    private say: (text: string) => void,
    private io?: DebugIO,
  ) {}

  private starting = false;

  get status(): DebugStatus {
    return this.session?.state ?? "idle";
  }
  get frames() {
    return this.session?.frames ?? [];
  }
  get activeFrameId(): number {
    return this.session?.activeFrameId ?? 0;
  }
  get watchesList(): string[] {
    return [...this.watches];
  }

  selectFrame(frameId: number) {
    this.session?.setActiveFrame(frameId);
  }

  relative(path: string): string {
    return this.session ? this.session.relative(path) : path;
  }

  addWatch(expr: string) {
    const trimmed = expr.trim();
    if (trimmed && !this.watches.includes(trimmed)) {
      this.watches.push(trimmed);
    }
  }

  removeWatch(expr: string) {
    this.watches = this.watches.filter((w) => w !== expr);
  }

  async evaluate(expr: string, context: "watch" | "hover" | "repl" = "watch") {
    const s = this.session;
    if (!s || s.state !== "paused") {
      throw new Error("The program isn't stopped");
    }
    return s.evaluate(expr, context);
  }

  // Starts debugging what the active file's adapter debugs (a Go file: its package) with the breakpoints of every loaded
  // buffer.
  // With `test`, only that test of the package runs (Go; <Space>rd). With `config`, what launch.json says runs instead.
  // `fileEnv` is what the configuration's envFile held; the configuration's own `env` wins over it.
  // `file` is the one that was open when the start was asked for (null: none), if the caller waited since.
  async start({
    test,
    config,
    fileEnv,
    file,
  }: { test?: string; config?: LaunchConfig; fileEnv?: Record<string, string>; file?: string | null } = {}) {
    if (this.disposed) {
      return;
    }
    if (this.starting || (this.session && this.session.state !== "ended")) {
      return this.say("Already debugging: <Space>dq stops it");
    }
    // a configuration is filled in completely before an adapter is started, so a mistake in it starts nothing
    const picked = config
      ? this.configured(config, fileEnv, file === undefined ? this.ed.activePath() : file)
      : this.activeFile();
    const { adapter, args } = picked;
    let program = picked.program;
    const active = this.ed.activePath();
    if (!config && adapter.resolve && this.io && active) {
      // reserved while the project is read, so a second start can't open a second adapter
      this.starting = true;
      try {
        program = `${this.root}/${await adapter.resolve(active, this.io)}`;
      } catch (e) {
        return this.disposed ? undefined : this.say(e instanceof Error ? e.message : String(e));
      } finally {
        this.starting = false;
      }
      if (this.disposed) {
        return;
      }
    }
    if (test !== undefined && !adapter.launchTest) {
      throw new Error(`No debug-test support for ${adapter.id}`); // before the adapter is started
    }
    const session = (this.session = new DebugSession(new DapClient(this.connect(adapter.id)), this.root, {
      state: (s) => {
        if (this.session === session) {
          this.onStatus(s);
        }
      },
      stopped: (at, reason) => {
        if (!at) {
          return this.say(`Stopped (${reason}), no source file for it`);
        }
        this.say(`Stopped (${reason}) at ${at.path}:${at.line}`);
        void this.ed.openAt(at.path, at.line, 0).then(
          () => this.ed.setDebugLine(at.path, at.line),
          () => {},
        );
      },
      output: (text) => void this.ed.appendOutput(text),
      ended: () => {
        this.ed.setDebugLine(null);
        if (this.session === session) {
          this.session = null;
        }
        this.onStatus("idle");
      },
      runInTerminal: this.ed.runInTerminal ? (args) => this.ed.runInTerminal!(args) : undefined,
    }));
    try {
      await session.start({
        breakpoints: this.ed.breakpoints(),
        program,
        launchArgs: args,
        adapter,
        test,
      });
    } catch (e) {
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  private activeFile() {
    const active = this.ed.activePath();
    const { adapter, target } = pickAdapter(active);
    requirePack(adapter.id, active ?? undefined);
    return { adapter, program: target ? `${this.root}/${target}` : undefined, args: undefined };
  }

  private configured(config: LaunchConfig, fileEnv: Record<string, string> | undefined, file: string | null) {
    if (config.request === "attach") {
      throw new Error("Attach is not supported yet");
    }
    const adapter = adapterForType(config.type);
    if (!adapter) {
      throw new Error(`No debug adapter for type "${config.type}"`);
    }
    requirePack(adapter.id);
    const filled = substitute(config, { root: this.root, file: file ?? undefined });
    // read by the caller, so the adapter never sees envFile; merged after substitute, so the file's values stay as written
    delete filled.envFile;
    if (fileEnv) {
      const env = filled.env ?? {};
      // lldb-dap also takes ["A=1"]; spreading that or a string would silently lose it
      if (typeof env !== "object" || Array.isArray(env)) {
        throw new Error(`"env" of "${config.name}" must be an object to combine it with envFile`);
      }
      filled.env = { ...fileEnv, ...env };
    }
    return { adapter, ...launchArgs(filled, adapter, this.root) };
  }

  async step(kind: Step) {
    const s = this.session;
    if (!s || s.state === "ended") {
      return this.say("Not debugging: <Space>dd starts");
    }
    if (s.state !== "paused") {
      return this.say("The program is running");
    }
    this.ed.setDebugLine(null);
    await s.resume(kind);
  }

  // The stopped program's scopes as rows to open: Watch (if any) and Locals/Arguments come open, Globals closed.
  // null: nothing is stopped.
  async variables(): Promise<Row[] | null> {
    const s = this.session;
    if (!s || s.state !== "paused") {
      return null;
    }
    const scopes = await s.scopes();
    const rows = scopes.map(scopeRow);
    for (let i = 0; i < rows.length; i++) {
      if (!scopes[i].expensive) {
        await toggle(rows[i], (ref) => s.variables(ref));
      }
    }
    if (this.watches.length) {
      const children: Row[] = [];
      for (const expr of this.watches) {
        try {
          const res = await s.evaluate(expr, "watch");
          children.push({
            name: expr,
            value: res.result,
            type: res.type ? `${res.type} (watch)` : "watch",
            ref: res.variablesReference ?? 0,
            open: false,
            isWatch: true,
          });
        } catch (e) {
          children.push({
            name: expr,
            value: e instanceof Error ? e.message : String(e),
            type: "error",
            ref: 0,
            open: false,
            isWatch: true,
          });
        }
      }
      rows.unshift({
        name: "Watch",
        value: "",
        ref: 0,
        open: true,
        children,
        isWatchScope: true,
      });
    }
    return rows;
  }

  // Opens or closes one row (loading its children the first time).
  toggleRow(row: Row) {
    const s = this.session;
    return s ? toggle(row, (ref) => s.variables(ref)) : Promise.resolve();
  }

  // The workbench is (again) there.
  attach() {
    this.disposed = false;
  }

  // The workbench goes away (another folder, a closed window): end the session without a word.
  dispose() {
    this.disposed = true;
    void this.session?.stop();
  }

  async stop() {
    if (!this.session) {
      return this.say("Not debugging");
    }
    await this.session.stop();
  }

  // A breakpoint changed in path while a session lives: the adapter gets the file's new breakpoints.
  breakpointsChanged(path: string, bps: (number | Breakpoint)[]) {
    if (this.session && this.session.state !== "ended") {
      void this.session.breakpoints(path, bps).catch(() => {});
    }
  }
}

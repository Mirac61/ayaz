// The terminals of the agent's commands (ACP terminal/*). The pane and its shell belong to the shell layer; this keeps
// the ids, the exit status and what a request may ask for, and is tested against a fake terminal.

// One running command: what it printed so far, its exit code once it ended, and how to end it.
export interface AgentTerm {
  text(): string;
  exit: Promise<number>; // the exit code; -1 when none came (a signal, a closed pane)
  kill(): void; // stops the process; the output stays readable
  release(): void; // stops the process and frees the pane
}

export interface TermLauncher {
  open(command: string, title: string, o: { cwd?: string; env?: Record<string, string> }): AgentTerm;
}

export interface TerminalHost {
  create(p: Record<string, unknown>): { terminalId: string };
  output(p: Record<string, unknown>): { output: string; truncated: boolean; exitStatus?: ExitStatus };
  waitForExit(p: Record<string, unknown>): Promise<ExitStatus>;
  kill(p: Record<string, unknown>): void;
  release(p: Record<string, unknown>): void;
}

interface ExitStatus {
  exitCode: number | null;
  signal: string | null;
}

export class BadTerminalParams extends Error {}

// A word for the login shell: single quotes keep spaces and $ in an argument as they are.
const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

export class AgentTerminals implements TerminalHost {
  private list = new Map<string, { term: AgentTerm; limit?: number; code?: number }>();
  private n = 0;

  // inside(path) throws when path is outside the workspace
  constructor(
    private launch: TermLauncher,
    private inside: (path: string) => unknown,
  ) {}

  create(p: Record<string, unknown>) {
    if (typeof p.command !== "string" || !p.command.trim()) {
      throw new BadTerminalParams("terminal/create needs a command (a string)");
    }
    const args = Array.isArray(p.args) ? p.args.map(String) : [];
    const cwd = typeof p.cwd === "string" && p.cwd ? p.cwd : undefined;
    if (cwd) {
      this.inside(cwd);
    }
    const env: Record<string, string> = {};
    for (const e of Array.isArray(p.env) ? p.env : []) {
      if (typeof e?.name === "string" && typeof e.value === "string") {
        env[e.name] = e.value;
      }
    }
    // without args the command may already be a whole line ("go test ./...")
    const line = args.length ? [p.command, ...args.map(quote)].join(" ") : p.command;
    const limit =
      Number.isInteger(p.outputByteLimit) && (p.outputByteLimit as number) >= 0 ? (p.outputByteLimit as number) : undefined;
    const term = this.launch.open(line, `Agent: ${line}`, { cwd, env });
    const id = `term-${++this.n}`;
    const entry: { term: AgentTerm; limit?: number; code?: number } = { term, limit };
    this.list.set(id, entry);
    term.exit.then((c) => (entry.code = c));
    return { terminalId: id };
  }

  private get(p: Record<string, unknown>) {
    const t = typeof p.terminalId === "string" ? this.list.get(p.terminalId) : undefined;
    if (!t) {
      throw new BadTerminalParams(`unknown terminal: ${String(p.terminalId)}`);
    }
    return t;
  }

  private status(code: number): ExitStatus {
    return { exitCode: code < 0 ? null : code, signal: null };
  }

  output(p: Record<string, unknown>) {
    const t = this.get(p);
    // The screen text ends in the pane's own "[process exited]" notice and the blank rows below it, which the command never printed.
    let output = t.term
      .text()
      .replace(/\[process exited\]\s*$/, "")
      .replace(/\n\s*$/, "\n");
    let truncated = false;
    if (t.limit !== undefined) {
      const bytes = new TextEncoder().encode(output);
      if (bytes.length > t.limit) {
        truncated = true;
        // from the start: the end of a build is what matters; a cut character at the new start is dropped
        output = new TextDecoder().decode(bytes.slice(bytes.length - t.limit)).replace(/^�+/, "");
      }
    }
    return { output, truncated, ...(t.code !== undefined && { exitStatus: this.status(t.code) }) };
  }

  async waitForExit(p: Record<string, unknown>) {
    return this.status(await this.get(p).term.exit);
  }

  kill(p: Record<string, unknown>) {
    this.get(p).term.kill();
  }

  release(p: Record<string, unknown>) {
    const t = this.get(p);
    this.list.delete(String(p.terminalId));
    t.term.release();
  }

  // The session ended: no command of it keeps running.
  releaseAll() {
    for (const t of this.list.values()) {
      t.term.release();
    }
    this.list.clear();
  }
}

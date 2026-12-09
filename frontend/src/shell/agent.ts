import {
  AcpClient,
  parseCommands,
  parseOptions,
  sliceLines,
  type AgentCommand,
  type AgentHost,
  type ConfigOption,
  type ContentBlock,
} from "../agent/acp";
import { loadHistory, saveConversation, type Saved } from "../agent/history";
import { Thread, type Entry } from "../agent/thread";
import type { Transport } from "../agent/transport";

// The coding agent as the workbench uses it: one session per window, its thread shown in the agent panel, its state
// in the status line. The panel is behind a small interface so this runs in tests.
export interface AgentView {
  changed(thread: Thread): void;
}

export type AgentStatus = "idle" | "working" | "missing" | "error";

// What the user is looking at when they ask: the file and cursor line, or the selected text.
const MENTIONS = 8; // files one question can bring
const MENTION_CHARS = 200_000; // of each

export interface AskContext {
  path: string;
  line: number;
  selection?: string;
}

export class AgentSession {
  private client: AcpClient | null = null;
  private sessionId = "";
  private connecting: Promise<void> | null = null;
  // counts the sessions that were dropped (reset, dispose, a missing command): an ask of an older one says nothing
  private gen = 0;
  private opts: ConfigOption[] = [];
  private cmds: AgentCommand[] = [];
  private stopAsked = false;
  private thread = new Thread();
  private id = String(Date.now());
  // an earlier conversation is shown: the agent knows nothing of it, so the next question starts a new one
  private past = false;
  private state: AgentStatus = "idle";
  // set once the workbench is gone: nothing may start or say anything after that
  disposed = false;

  constructor(
    private root: string,
    private view: AgentView,
    private connect: (command: string) => Transport,
    private command: () => string,
    private readFile: (relative: string) => Promise<string>,
    private onStatus: (s: AgentStatus) => void,
    private say: (text: string) => void,
  ) {}

  // The workbench is (again) there: StrictMode runs setup, cleanup, setup on the same instance.
  attach() {
    this.disposed = false;
  }

  // Earlier conversations in this workspace, newest first.
  history(): Saved[] {
    return loadHistory(this.root);
  }

  // The commands and skills the agent offers, typed as /name.
  get commands(): readonly AgentCommand[] {
    return this.cmds;
  }

  // What the agent lets you choose for this session: model, thinking depth, mode.
  get options(): readonly ConfigOption[] {
    return this.opts;
  }

  get entries(): readonly Entry[] {
    return this.thread.entries;
  }

  get status(): AgentStatus {
    return this.state;
  }

  private set(s: AgentStatus) {
    this.state = s;
    if (s !== "working" && !this.past) {
      saveConversation(this.root, this.id, this.thread.entries);
    }
    if (!this.disposed) {
      this.onStatus(s);
    }
  }

  // The agent's command isn't in PATH (the Go side said so): the status line names it.
  missingCommand(command: string) {
    this.drop();
    this.set("missing");
    this.say(`${command} not found in PATH: set "agent.command" in settings.json`);
  }

  private show = () => this.view.changed(this.thread);

  // Edits by the agent are not applied yet (the review comes with the next step): read-only for now.
  private host: AgentHost = {
    readTextFile: async (path, line, limit) => sliceLines(await this.readFile(this.relative(path)), line, limit),
    writeTextFile: () => Promise.reject(new Error("Ayaz does not apply agent edits yet")),
    requestPermission: async () => "cancelled",
  };

  private relative(path: string) {
    const slash = (p: string) => p.replace(/\\/g, "/");
    const root = slash(this.root).replace(/\/?$/, "/");
    return slash(path).startsWith(root) ? slash(path).slice(root.length) : path;
  }

  private drop() {
    this.gen++;
    this.client?.close();
    this.client = null;
    this.connecting = null;
    this.sessionId = "";
  }

  // Connects once; later asks use the same session.
  private ensure(): Promise<void> {
    this.connecting ??= (async () => {
      const t = this.connect(this.command());
      const c = new AcpClient(t, this.host);
      c.onUpdate = (_, u) => {
        if (this.client !== c) {
          return; // a session that was dropped
        }
        if (u.sessionUpdate === "config_option_update") {
          this.opts = parseOptions((u as { configOptions: unknown }).configOptions);
        } else if (u.sessionUpdate === "available_commands_update") {
          this.cmds = parseCommands((u as unknown as { availableCommands: unknown }).availableCommands);
        } else {
          this.thread.apply(u);
        }
        this.show();
      };
      this.client = c;
      await c.initialize();
      const s = await c.openSession(this.root);
      this.sessionId = s.sessionId;
      this.opts = s.options;
      this.show();
    })();
    return this.connecting;
  }

  // Sends text (with what the user is looking at) and shows the answer as it streams in.
  async ask(text: string, ctx?: AskContext) {
    if (this.state === "working") {
      return this.say("The agent is still working: <Space>Ix stops it");
    }
    if (this.past) {
      void this.reset(); // synchronous: a second ask in this tick still meets "working"
    }
    this.set("working"); // before the first await: a second ask in the same tick is refused
    this.stopAsked = false;
    const gen = this.gen;
    this.thread.user(text);
    try {
      this.show();
      await this.ensure();
      if (gen !== this.gen) {
        return;
      }
      if (this.stopAsked) {
        return this.set("idle"); // stopped while the agent was still starting
      }
      const blocks: ContentBlock[] = [{ type: "text", text }, ...(await this.mentioned(text))];
      if (ctx?.selection) {
        blocks.push({ type: "resource", resource: { uri: fileUri(this.root, ctx.path), text: ctx.selection } });
      } else if (ctx) {
        blocks.push({ type: "text", text: `(I am looking at ${ctx.path}, line ${ctx.line})` });
      }
      await this.client!.prompt(this.sessionId, blocks);
      if (gen === this.gen) {
        this.set("idle");
      }
    } catch (e) {
      await this.failed(e, gen);
    }
  }

  // The files named as @path in the question, read and sent along. A name that isn't a readable file stays plain text.
  private async mentioned(text: string): Promise<ContentBlock[]> {
    const paths = [...new Set([...text.matchAll(/(?:^|\s)@(\S+)/g)].map((m) => m[1]))].slice(0, MENTIONS);
    const out: ContentBlock[] = [];
    for (const p of paths) {
      try {
        out.push({
          type: "resource",
          resource: { uri: fileUri(this.root, p), text: (await this.readFile(p)).slice(0, MENTION_CHARS) },
        });
      } catch {
        // not a file
      }
    }
    return out;
  }

  private async failed(e: unknown, gen: number) {
    if ((e as Error).message === "The agent ended") {
      // a command that isn't there: Go closes the stream right after it says so, in either order
      await new Promise((r) => setTimeout(r, 100));
    }
    if (gen !== this.gen) {
      return; // reset, closed or said missing meanwhile
    }
    this.drop(); // the next ask starts a fresh session
    this.set("error");
    this.say(`Agent: ${(e as Error).message}`);
  }

  // Starts the agent before the first question, so its models and modes can be chosen.
  async prepare() {
    if (this.connecting || this.disposed) {
      return;
    }
    const gen = this.gen;
    try {
      await this.ensure();
    } catch (e) {
      await this.failed(e, gen);
    }
  }

  async setOption(id: string, value: string) {
    if (!this.client || !this.sessionId) {
      return;
    }
    try {
      this.opts = await this.client.setOption(this.sessionId, id, value);
    } catch (e) {
      this.say(`Agent: ${(e as Error).message}`);
    }
    this.show();
  }

  cancel() {
    if (this.state !== "working") {
      return;
    }
    this.stopAsked = true;
    if (this.sessionId && this.client) {
      this.client.cancel(this.sessionId);
    }
  }

  // A new session with an empty thread.
  async reset() {
    this.drop();
    this.opts = [];
    this.cmds = [];
    this.thread = new Thread();
    this.id = String(Date.now());
    this.past = false;
    this.set("idle");
    this.show();
  }

  // Shows an earlier conversation, read-only.
  async open(saved: Saved) {
    if (this.state === "working") {
      return this.say("The agent is still working: <Space>Ix stops it");
    }
    this.drop();
    this.opts = [];
    this.cmds = [];
    this.thread = new Thread();
    this.thread.entries = structuredClone(saved.entries);
    this.id = saved.id;
    this.past = true;
    this.set("idle");
    this.show();
  }

  dispose() {
    this.disposed = true;
    this.drop();
  }
}

// file:///ws/a%20b.go, also for a Windows root (C:\\ws → file:///C:/ws)
export function fileUri(root: string, rel: string): string {
  const path = `${root}/${rel}`.replace(/\\/g, "/").replace(/\/+/g, "/");
  const abs = path.startsWith("/") ? path : `/${path}`;
  return `file://${abs
    .split("/")
    .map((seg) => (/^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join("/")}`;
}

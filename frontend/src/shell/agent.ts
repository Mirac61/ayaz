import { AcpClient, sliceLines, type AgentHost, type ContentBlock } from "../agent/acp";
import { Thread, toMarkdown } from "../agent/thread";
import type { Transport } from "../agent/transport";

// The coding agent as the workbench uses it: one session per window, its thread shown in a read-only Markdown tab
// (agent://thread), its state in the status line. The editor is behind a small interface so this runs in tests.
export interface AgentEditor {
  setThread(markdown: string): Promise<void>;
}

export type AgentStatus = "idle" | "working" | "missing" | "error";

// What the user is looking at when they ask: the file and cursor line, or the selected text.
export interface AskContext {
  path: string;
  line: number;
  selection?: string;
}

export class AgentSession {
  private client: AcpClient | null = null;
  private sessionId = "";
  private connecting: Promise<void> | null = null;
  private thread = new Thread();
  private state: AgentStatus = "idle";
  // set once the workbench is gone: nothing may start or say anything after that
  disposed = false;

  constructor(
    private root: string,
    private ed: AgentEditor,
    private connect: (command: string) => Transport,
    private command: () => string,
    private readFile: (relative: string) => Promise<string>,
    private onStatus: (s: AgentStatus) => void,
    private say: (text: string) => void,
  ) {}

  get status(): AgentStatus {
    return this.state;
  }

  private set(s: AgentStatus) {
    this.state = s;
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

  private show = () => this.ed.setThread(toMarkdown(this.thread));

  // Edits by the agent are not applied yet (the review comes with the next step): read-only for now.
  private host: AgentHost = {
    readTextFile: async (path, line, limit) => sliceLines(await this.readFile(this.relative(path)), line, limit),
    writeTextFile: () => Promise.reject(new Error("Ayaz does not apply agent edits yet")),
    requestPermission: async () => "cancelled",
  };

  private relative(path: string) {
    const root = this.root.endsWith("/") ? this.root : `${this.root}/`;
    return path.startsWith(root) ? path.slice(root.length) : path;
  }

  private drop() {
    this.client?.close();
    this.client = null;
    this.connecting = null;
  }

  // Connects once; later asks use the same session.
  private ensure(): Promise<void> {
    this.connecting ??= (async () => {
      const t = this.connect(this.command());
      const c = new AcpClient(t, this.host);
      c.onUpdate = (_, u) => {
        this.thread.apply(u);
        void this.show();
      };
      this.client = c;
      await c.initialize();
      this.sessionId = await c.newSession(this.root);
    })();
    return this.connecting;
  }

  // Sends text (with what the user is looking at) and shows the answer as it streams in.
  async ask(text: string, ctx?: AskContext) {
    if (this.state === "working") {
      return this.say("The agent is still working: <Space>Ix stops it");
    }
    this.thread.user(text);
    await this.show();
    this.set("working");
    try {
      await this.ensure();
      const blocks: ContentBlock[] = [{ type: "text", text }];
      if (ctx?.selection) {
        blocks.push({ type: "resource", resource: { uri: `file://${this.root}/${ctx.path}`, text: ctx.selection } });
      } else if (ctx) {
        blocks.push({ type: "text", text: `(I am looking at ${ctx.path}, line ${ctx.line})` });
      }
      await this.client!.prompt(this.sessionId, blocks);
      if (this.status === "working") {
        this.set("idle");
      }
    } catch (e) {
      if (this.status === "missing") {
        return;
      }
      this.drop(); // the next ask starts a fresh session
      this.set("error");
      this.say(`Agent: ${(e as Error).message}`);
    }
  }

  cancel() {
    if (this.client && this.state === "working") {
      this.client.cancel(this.sessionId);
    }
  }

  // A new session with an empty thread.
  async reset() {
    this.drop();
    this.thread = new Thread();
    this.set("idle");
    await this.show();
  }

  dispose() {
    this.disposed = true;
    this.drop();
  }
}

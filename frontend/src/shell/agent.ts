import { AcpClient, sliceLines, type AgentHost, type ContentBlock } from "../agent/acp";
import { Thread, type Entry } from "../agent/thread";
import type { Transport } from "../agent/transport";

// The coding agent as the workbench uses it: one session per window, its thread shown in the agent panel, its state
// in the status line. The panel is behind a small interface so this runs in tests.
export interface AgentView {
  changed(thread: Thread): void;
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
  // counts the sessions that were dropped (reset, dispose, a missing command): an ask of an older one says nothing
  private gen = 0;
  private stopAsked = false;
  private thread = new Thread();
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

  get entries(): readonly Entry[] {
    return this.thread.entries;
  }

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
        this.thread.apply(u);
        this.show();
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
      const blocks: ContentBlock[] = [{ type: "text", text }];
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
    this.thread = new Thread();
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

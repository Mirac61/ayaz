import type { Transport } from "./transport";

// A small Agent Client Protocol client: JSON-RPC 2.0, one message per transport frame. No package, the protocol is
// this thin. Ayaz is the client: it answers the agent's file and permission requests through an AgentHost.

export type ContentBlock =
  { type: "text"; text: string } | { type: "resource"; resource: { uri: string; text: string; mimeType?: string } };

export type ToolStatus = "pending" | "in_progress" | "completed" | "failed";

export interface ToolCall {
  toolCallId: string;
  title?: string;
  kind?: string;
  status?: ToolStatus;
}

export type SessionUpdate =
  | { sessionUpdate: "agent_message_chunk" | "agent_thought_chunk" | "user_message_chunk"; content: ContentBlock }
  | ({ sessionUpdate: "tool_call" } & ToolCall)
  | ({ sessionUpdate: "tool_call_update" } & ToolCall)
  | { sessionUpdate: "plan"; entries: { content: string; status: string; priority?: string }[] }
  | { sessionUpdate: string };

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

export interface AgentHost {
  // line is 1-based, as in the protocol
  readTextFile(path: string, line?: number, limit?: number): Promise<string>;
  writeTextFile(path: string, text: string): Promise<void>;
  // the chosen optionId, or "cancelled"
  requestPermission(toolCall: ToolCall, options: PermissionOption[]): Promise<string>;
}

export const PROTOCOL_VERSION = 1;

interface Message {
  id?: number | string;
  method?: string;
  params?: any;
  result?: unknown;
  error?: { code: number; message: string };
}

export class AcpClient {
  private id = 0;
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private done = false;
  onUpdate: (sessionId: string, update: SessionUpdate) => void = () => {};

  constructor(
    private t: Transport,
    private host: AgentHost,
  ) {
    t.onMessage((raw) => void this.handle(JSON.parse(raw) as Message));
    t.onClose(() => this.end("The agent ended"));
  }

  initialize(clientInfo = { name: "ayaz", version: "0" }) {
    return this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
      clientInfo,
    });
  }

  async newSession(cwd: string): Promise<string> {
    return (await this.request<{ sessionId: string }>("session/new", { cwd, mcpServers: [] })).sessionId;
  }

  // Resolves with the stopReason ("end_turn", "cancelled", ...) once the agent is done with the prompt.
  async prompt(sessionId: string, prompt: ContentBlock[]): Promise<string> {
    return (await this.request<{ stopReason: string }>("session/prompt", { sessionId, prompt })).stopReason;
  }

  // The agent answers the open prompt with stopReason "cancelled".
  cancel(sessionId: string) {
    this.write({ method: "session/cancel", params: { sessionId } });
  }

  close() {
    this.end("The agent session was closed");
    this.t.close();
  }

  private request<T>(method: string, params: object): Promise<T> {
    if (this.done) {
      return Promise.reject(new Error("The agent ended"));
    }
    const id = ++this.id;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  private write(m: object) {
    this.t.send(JSON.stringify({ jsonrpc: "2.0", ...m }));
  }

  private end(why: string) {
    if (this.done) {
      return;
    }
    this.done = true;
    for (const p of this.pending.values()) {
      p.reject(new Error(why));
    }
    this.pending.clear();
  }

  private async handle(m: Message) {
    if (m.method === undefined) {
      const p = typeof m.id === "number" ? this.pending.get(m.id) : undefined;
      if (!p) {
        return;
      }
      this.pending.delete(m.id as number);
      return m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
    if (m.id === undefined) {
      if (m.method === "session/update") {
        this.onUpdate(m.params.sessionId, m.params.update);
      }
      return;
    }
    // an agent request: always answered, with an error when it fails or is unknown
    try {
      this.write({ id: m.id, result: await this.serve(m.method, m.params ?? {}) });
    } catch (e) {
      const unknown = e instanceof UnknownMethod;
      this.write({ id: m.id, error: { code: unknown ? -32601 : -32000, message: (e as Error).message } });
    }
  }

  private async serve(method: string, p: any): Promise<object> {
    if (method === "fs/read_text_file") {
      return { content: await this.host.readTextFile(p.path, p.line, p.limit) };
    }
    if (method === "fs/write_text_file") {
      await this.host.writeTextFile(p.path, p.content);
      return {};
    }
    if (method === "session/request_permission") {
      const optionId = await this.host.requestPermission(p.toolCall, p.options);
      return { outcome: optionId === "cancelled" ? { outcome: "cancelled" } : { outcome: "selected", optionId } };
    }
    throw new UnknownMethod(`method not found: ${method}`);
  }
}

class UnknownMethod extends Error {}

// The lines of text from line (1-based) on, at most limit of them: what fs/read_text_file asks for.
export function sliceLines(text: string, line?: number, limit?: number): string {
  if (line === undefined && limit === undefined) {
    return text;
  }
  const from = Math.max((line ?? 1) - 1, 0);
  const lines = text.split("\n");
  return lines.slice(from, limit === undefined ? undefined : from + limit).join("\n");
}

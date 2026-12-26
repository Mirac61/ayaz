import type { TerminalHost } from "./terminals";
import { BadTerminalParams } from "./terminals";
import type { McpServerSetting } from "../core/settings";
import type { Transport } from "./transport";

// A small Agent Client Protocol client: JSON-RPC 2.0, one message per transport frame. No package, the protocol is
// this thin. Ayaz is the client: it answers the agent's file and permission requests through an AgentHost.

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "resource"; resource: { uri: string; text: string; mimeType?: string } }
  | { type: "image"; mimeType: string; data: string }
  | { type: "resource_link"; uri: string; name: string; mimeType?: string; size?: number };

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
  | { sessionUpdate: "config_option_update"; configOptions: unknown }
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
  // commands the agent runs in terminals of Ayaz; without it the capability is not announced
  terminal?: TerminalHost;
}

// A setting the agent offers for its session (model, thinking depth, mode …): one of a few values.
export interface ConfigOption {
  id: string;
  name: string;
  category?: string; // "model", "thought_level", "mode" …
  currentValue: string;
  options: { value: string; name: string; description?: string }[];
}

// A command or skill the agent offers: typed as /name in the question.
export interface AgentCommand {
  name: string;
  description: string;
  hint?: string; // what follows the name, e.g. "<file>"
}

export function parseCommands(raw: unknown): AgentCommand[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return (raw as Record<string, any>[])
    .filter((c) => c && typeof c.name === "string" && c.name)
    .map((c) => ({
      name: c.name,
      description: typeof c.description === "string" ? c.description : "",
      hint: typeof c.input?.hint === "string" ? c.input.hint : undefined,
    }));
}

// The select options of a session/new or set_config_option answer; groups of values are flattened, anything else
// (booleans) is left out.
function legacyOptions(r: Record<string, any>): ConfigOption[] {
  const out: ConfigOption[] = [];
  const pick = (id: string, name: string, cur: unknown, list: unknown, key: string) => {
    if (Array.isArray(list) && list.length && typeof cur === "string") {
      out.push({
        id,
        name,
        category: id,
        currentValue: cur,
        options: list
          .filter((v: any) => typeof v?.[key] === "string")
          .map((v: any) => ({ value: v[key], name: String(v.name ?? v[key]), description: v.description || undefined })),
      });
    }
  };
  pick("mode", "Mode", r.modes?.currentModeId, r.modes?.availableModes, "id");
  pick("model", "Model", r.models?.currentModelId, r.models?.availableModels, "modelId");
  return out;
}

export function parseOptions(raw: unknown): ConfigOption[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: ConfigOption[] = [];
  for (const o of raw as Record<string, any>[]) {
    if (!o || o.type !== "select" || typeof o.id !== "string" || !Array.isArray(o.options)) {
      continue;
    }
    const values = o.options.flatMap((v: any) => (Array.isArray(v?.options) ? v.options : [v]));
    out.push({
      id: o.id,
      name: String(o.name ?? o.id),
      category: typeof o.category === "string" ? o.category : undefined,
      currentValue: String(o.currentValue ?? ""),
      options: values
        .filter((v: any) => typeof v?.value === "string")
        .map((v: any) => ({ value: v.value, name: String(v.name ?? v.value), description: v.description || undefined })),
    });
  }
  return out;
}

export const PROTOCOL_VERSION = 1;

interface Message {
  id?: number | string;
  method?: string;
  params?: any;
  result?: unknown;
  error?: { code: number; message: string };
}

// A server of settings.json "agent.mcpServers" in ACP form. Entries the agent cannot run (a URL server without http
// support) or that lack a name or command are left out, and each says why in `skipped`.
export function acpMcpServers(
  list: readonly McpServerSetting[],
  canHttp: boolean,
): { servers: Record<string, unknown>[]; skipped: string[] } {
  const servers: Record<string, unknown>[] = [];
  const skipped: string[] = [];
  // { NAME: "value" } as ACP's list of name and value; null when a value is not a string
  const pairs = (o: unknown) => {
    const list = o && typeof o === "object" ? Object.entries(o) : [];
    if (list.some(([, v]) => typeof v !== "string")) {
      return null;
    }
    return list.map(([name, value]) => ({ name, value: String(value) }));
  };
  list.forEach((m, i) => {
    const name = typeof m.name === "string" ? m.name.trim() : "";
    const label = name || `#${i + 1}`;
    if (!name) {
      skipped.push(`${label}: no name`);
    } else if (m.type !== undefined && m.type !== "http" && m.type !== "stdio") {
      skipped.push(`${label}: type ${JSON.stringify(m.type)} is not supported`);
    } else if (m.type === "http") {
      const headers = pairs(m.headers);
      if (typeof m.url !== "string" || !m.url) {
        skipped.push(`${label}: no url`);
      } else if (!canHttp) {
        skipped.push(`${label}: the agent takes no http servers`);
      } else if (!headers) {
        skipped.push(`${label}: a header value is not a string`);
      } else {
        servers.push({ type: "http", name, url: m.url, headers });
      }
    } else if (typeof m.command !== "string" || !m.command.trim()) {
      skipped.push(`${label}: no command`);
    } else {
      const args = m.args === undefined ? [] : m.args;
      const env = pairs(m.env);
      if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) {
        skipped.push(`${label}: args must be a list of strings`);
      } else if (!env) {
        skipped.push(`${label}: an env value is not a string`);
      } else {
        servers.push({ name, command: m.command.trim(), args, env });
      }
    }
  });
  return { servers, skipped };
}

export class AcpClient {
  private id = 0;
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private done = false;
  // open permission requests by agent request id: the session they belong to and whether cancel() already answered
  private asking = new Map<number | string, { sessionId: string; answered: boolean }>();
  onUpdate: (sessionId: string, update: SessionUpdate) => void = () => {};

  constructor(
    private t: Transport,
    private host: AgentHost,
  ) {
    t.onMessage((raw) => {
      let m: unknown;
      try {
        m = JSON.parse(raw);
      } catch {
        return; // a banner or blank line on the agent's stdout is not a message
      }
      if (m && typeof m === "object") {
        this.handle(m as Message).catch((e) => console.error("acp:", e));
      }
    });
    t.onClose(() => this.end("The agent ended"));
  }

  initialize(clientInfo = { name: "ayaz", version: "0" }) {
    return this.request<{
      agentCapabilities?: {
        loadSession?: boolean;
        promptCapabilities?: { image?: boolean };
        sessionCapabilities?: { close?: unknown };
        mcpCapabilities?: { http?: boolean };
      };
    }>("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: this.host.terminal !== undefined },
      clientInfo,
    }).then((r) => {
      this.canImage = r?.agentCapabilities?.promptCapabilities?.image === true;
      this.canLoad = r?.agentCapabilities?.loadSession === true;
      this.canClose = r?.agentCapabilities?.sessionCapabilities?.close != null;
      this.canHttp = r?.agentCapabilities?.mcpCapabilities?.http === true;
      return r;
    });
  }

  // Whether the agent takes images in a prompt (initialize said so); the panel offers the paste only then.
  canImage = false;

  // Whether the agent can take up an earlier session again (initialize said so).
  canLoad = false;

  // Whether the agent ends a session on session/close (initialize said so).
  canClose = false;

  // Whether the agent runs MCP servers given by URL (initialize said so).
  canHttp = false;

  // The MCP servers of settings.json; openSession hands them to the agent, and `skipped` says which it could not.
  mcpServers: McpServerSetting[] = [];
  skipped: string[] = [];

  // Ends a session the client no longer needs. Claude's adapter runs one CLI process (with its MCP servers) per
  // session, so an unclosed side session keeps hundreds of MB alive until the agent ends.
  async closeSession(sessionId: string) {
    if (this.canClose && !this.done) {
      await this.request("session/close", { sessionId });
    }
  }

  // the transport closed or close() was called: nothing can be asked anymore
  get ended() {
    return this.done;
  }

  async newSession(cwd: string): Promise<string> {
    return (await this.openSession(cwd)).sessionId;
  }

  // Older agents (claude-code-acp 0.16) offer `models` and `modes` instead of configOptions; they are shown as the same two options.
  private legacy = new Map<string, ConfigOption[]>();

  // A new session with the options the agent offers for it.
  // withMcp false: a side session (the title) needs no MCP servers, and each one would start them again.
  async openSession(cwd: string, withMcp = true): Promise<{ sessionId: string; options: ConfigOption[] }> {
    const mcpServers = withMcp ? this.servers() : [];
    const r = await this.request<Record<string, any>>("session/new", { cwd, mcpServers });
    return { sessionId: r.sessionId, options: this.optionsOf(r.sessionId, r) };
  }

  // Takes up an earlier session. The agent replays its history as session updates before it answers.
  async loadSession(sessionId: string, cwd: string): Promise<{ sessionId: string; options: ConfigOption[] }> {
    const r = await this.request<Record<string, any> | null>("session/load", { sessionId, cwd, mcpServers: this.servers() });
    return { sessionId, options: this.optionsOf(sessionId, r ?? {}) };
  }

  private servers() {
    const mcp = acpMcpServers(this.mcpServers, this.canHttp);
    this.skipped = mcp.skipped;
    return mcp.servers;
  }

  private optionsOf(sessionId: string, r: Record<string, any>): ConfigOption[] {
    let options = parseOptions(r.configOptions);
    if (!options.length) {
      options = legacyOptions(r);
      if (options.length) {
        this.legacy.set(sessionId, options);
      }
    }
    return options;
  }

  // Sets one option; the agent answers with all of them, as they are now.
  async setOption(sessionId: string, configId: string, value: string): Promise<ConfigOption[]> {
    const old = this.legacy.get(sessionId);
    if (old) {
      await this.request(configId === "model" ? "session/set_model" : "session/set_mode", {
        sessionId,
        [configId === "model" ? "modelId" : "modeId"]: value,
      });
      // after the await: a mode notification that arrived while the model change was pending is in `old` too
      const next = (this.legacy.get(sessionId) ?? old).map((o) => (o.id === configId ? { ...o, currentValue: value } : o));
      this.legacy.set(sessionId, next);
      return next;
    }
    const r = await this.request<{ configOptions?: unknown }>("session/set_config_option", { sessionId, configId, value });
    return parseOptions(r.configOptions);
  }

  // Resolves with the stopReason ("end_turn", "cancelled", ...) once the agent is done with the prompt.
  async prompt(sessionId: string, prompt: ContentBlock[]): Promise<string> {
    return (await this.request<{ stopReason: string }>("session/prompt", { sessionId, prompt })).stopReason;
  }

  // The agent answers the open prompt with stopReason "cancelled".
  cancel(sessionId: string) {
    this.write({ method: "session/cancel", params: { sessionId } });
    // the protocol wants open permission requests of the session answered "cancelled"; the host's later answer is dropped
    for (const [id, a] of this.asking) {
      if (a.sessionId === sessionId && !a.answered) {
        a.answered = true;
        this.write({ id, result: { outcome: { outcome: "cancelled" } } });
      }
    }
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
      if (m.method === "session/update" && typeof m.params?.sessionId === "string" && m.params.update) {
        try {
          const { sessionUpdate, currentModeId } = m.params.update;
          const old = this.legacy.get(m.params.sessionId);
          // or the next model change would bring the old mode back
          if (old && sessionUpdate === "current_mode_update" && typeof currentModeId === "string") {
            this.legacy.set(
              m.params.sessionId,
              old.map((o) => (o.id === "mode" ? { ...o, currentValue: currentModeId } : o)),
            );
          }
          this.onUpdate(m.params.sessionId, m.params.update);
        } catch (e) {
          console.error("acp:", e);
        }
      }
      return;
    }
    // an agent request: always answered, with an error when it fails or is unknown
    const id = m.id;
    const ask =
      m.method === "session/request_permission" ? { sessionId: String(m.params?.sessionId), answered: false } : undefined;
    if (ask) {
      this.asking.set(id, ask);
    }
    let reply: object;
    try {
      if (this.done) {
        throw new Error("The agent session ended");
      }
      reply = { id, result: await this.serve(m.method, m.params ?? {}) };
    } catch (e) {
      const code =
        e instanceof UnknownMethod ? -32601 : e instanceof BadParams || e instanceof BadTerminalParams ? -32602 : -32000;
      reply = { id, error: { code, message: (e as Error).message } };
    }
    this.asking.delete(id);
    if (!ask?.answered) {
      this.write(reply);
    }
  }

  private async serve(method: string, p: any): Promise<object> {
    const int = (v: unknown) => v === undefined || v === null || (Number.isInteger(v) && (v as number) >= 0);
    if (method === "fs/read_text_file") {
      if (typeof p.path !== "string" || !int(p.line) || !int(p.limit)) {
        throw new BadParams("fs/read_text_file needs a path and whole numbers for line and limit");
      }
      return { content: await this.host.readTextFile(p.path, p.line ?? undefined, p.limit ?? undefined) };
    }
    if (method === "fs/write_text_file") {
      if (typeof p.path !== "string" || typeof p.content !== "string") {
        throw new BadParams("fs/write_text_file needs a path and content (strings)");
      }
      await this.host.writeTextFile(p.path, p.content);
      return {};
    }
    if (method === "session/request_permission") {
      const optionId = await this.host.requestPermission(p.toolCall, p.options);
      return { outcome: optionId === "cancelled" ? { outcome: "cancelled" } : { outcome: "selected", optionId } };
    }
    const term = this.host.terminal;
    if (term && method.startsWith("terminal/")) {
      switch (method) {
        case "terminal/create":
          return term.create(p);
        case "terminal/output":
          return term.output(p);
        case "terminal/wait_for_exit":
          return term.waitForExit(p);
        case "terminal/kill":
          term.kill(p);
          return {};
        case "terminal/release":
          term.release(p);
          return {};
      }
    }
    throw new UnknownMethod(`method not found: ${method}`);
  }
}

class UnknownMethod extends Error {}
class BadParams extends Error {}

// The lines of text from line (1-based) on, at most limit of them: what fs/read_text_file asks for.
export function sliceLines(text: string, line?: number, limit?: number): string {
  if (line === undefined && limit === undefined) {
    return text;
  }
  const from = Math.max((line ?? 1) - 1, 0);
  const lines = text.split("\n");
  return lines.slice(from, limit === undefined ? undefined : from + limit).join("\n");
}

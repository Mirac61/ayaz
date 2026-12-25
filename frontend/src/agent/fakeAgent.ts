import type { Transport } from "./transport";

interface FakeOptions {
  // session/prompt fails with this message
  failPrompt?: string;
  // the agent asks for a permission and writes a file while a prompt runs
  edit?: { path: string; text: string };
  // session/new answers like claude-code-acp 0.16: models and modes, no configOptions
  legacy?: boolean;
  // what a second session (the one that writes the conversation's title) answers
  title?: string;
  // set_config_option answers with the options other than the mode only
  partial?: boolean;
  // the initialize answer advertises the image prompt capability
  image?: boolean;
  // the initialize answer advertises session/load; loadFails: the agent no longer has the session
  load?: boolean;
  loadFails?: boolean;
  // the initialize answer advertises session/close
  close?: boolean;
  // the initialize answer advertises MCP servers given by URL
  http?: boolean;
}

// A scripted ACP agent: answers initialize, session/new and session/prompt (chunks, a tool call, a permission request,
// a file write), records what the client sent, and lets the test close the connection.
export function fakeAgent(opts: FakeOptions = {}) {
  const got: { method?: string; params?: any; id?: number }[] = [];
  const replies: any[] = []; // what the client answered to the agent's own requests
  let toClient: (json: string) => void = () => {};
  let closed: () => void = () => {};
  let nextId = 100;
  let sessions = 0;
  const current: Record<string, string> = { model: "sonnet", effort: "high", mode: "default" };
  const options = () => [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: current.model,
      options: [
        { value: "sonnet", name: "Sonnet 5.5" },
        { value: "opus", name: "Opus 5.5", description: "Slower, thorough" },
      ],
    },
    {
      id: "effort",
      name: "Effort",
      category: "thought_level",
      type: "select",
      currentValue: current.effort,
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: current.mode,
      options: [
        {
          group: "g",
          name: "Modes",
          options: [
            { value: "default", name: "Ask" },
            { value: "plan", name: "Plan" },
          ],
        },
      ],
    },
    { id: "brave", name: "Brave", type: "boolean", currentValue: false },
  ];
  let prompting: { id: number } | undefined;
  const out = (o: object) => queueMicrotask(() => toClient(JSON.stringify({ jsonrpc: "2.0", ...o })));
  const update = (u: object) => out({ method: "session/update", params: { sessionId: "s1", update: u } });
  const ask = (method: string, params: object) => {
    const id = nextId++;
    out({ id, method, params });
    return id;
  };
  const transport: Transport = {
    send(raw) {
      const m = JSON.parse(raw);
      if (m.method === undefined) {
        return void replies.push(m);
      }
      got.push({ method: m.method, params: m.params, id: m.id });
      if (m.method === "initialize") {
        out({
          id: m.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: {
              promptCapabilities: { image: opts.image === true },
              ...(opts.load && { loadSession: true }),
              ...(opts.close && { sessionCapabilities: { close: {} } }),
              ...(opts.http && { mcpCapabilities: { http: true } }),
            },
          },
        });
      } else if (m.method === "session/load") {
        if (opts.loadFails) {
          out({ id: m.id, error: { code: -32000, message: "no such session" } });
        } else {
          // the replay, then the answer
          update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "replayed" } });
          out({ id: m.id, result: {} });
        }
      } else if (m.method === "session/new") {
        const sid = sessions++ === 0 ? "s1" : `t${sessions}`;
        Object.assign(current, { model: "sonnet", effort: "high", mode: "default" });
        out({
          id: m.id,
          result: opts.legacy
            ? {
                sessionId: sid,
                models: {
                  currentModelId: "sonnet",
                  availableModels: [
                    { modelId: "default", name: "Default" },
                    { modelId: "sonnet", name: "Sonnet" },
                  ],
                },
                modes: {
                  currentModeId: "default",
                  availableModes: [
                    { id: "default", name: "Default" },
                    { id: "plan", name: "Plan" },
                  ],
                },
              }
            : { sessionId: sid, configOptions: options() },
        });
        update({
          sessionUpdate: "available_commands_update",
          availableCommands: [
            { name: "review", description: "Review the changes", input: { hint: "<branch>" } },
            { name: "init", description: "" },
            { oops: 1 },
          ],
        });
      } else if (m.method === "session/set_config_option") {
        current[m.params.configId] = m.params.value;
        out({ id: m.id, result: { configOptions: opts.partial ? options().filter((o) => o.id !== "mode") : options() } });
      } else if (m.method === "session/set_model" || m.method === "session/set_mode" || m.method === "session/close") {
        out({ id: m.id, result: {} });
      } else if (m.method === "session/cancel") {
        if (prompting) {
          out({ id: prompting.id, result: { stopReason: "cancelled" } });
          prompting = undefined;
        }
      } else if (m.method === "session/prompt" && m.params.sessionId !== "s1") {
        const sessionId = m.params.sessionId;
        out({
          method: "session/update",
          params: {
            sessionId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: opts.title ?? "A short title" } },
          },
        });
        out({ id: m.id, result: { stopReason: "end_turn" } });
      } else if (m.method === "session/prompt") {
        if (opts.failPrompt) {
          return out({ id: m.id, error: { code: -32000, message: opts.failPrompt } });
        }
        prompting = { id: m.id };
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } });
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: " world" } });
        update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit a.txt", kind: "edit", status: "pending" });
        if (opts.edit) {
          ask("session/request_permission", {
            sessionId: "s1",
            toolCall: { toolCallId: "t1", title: "Edit a.txt", kind: "edit" },
            options: [
              { optionId: "once", name: "Allow once", kind: "allow_once" },
              { optionId: "always", name: "Allow always", kind: "allow_always" },
              { optionId: "no", name: "Reject", kind: "reject_once" },
            ],
          });
          ask("fs/write_text_file", { sessionId: "s1", path: opts.edit.path, content: opts.edit.text });
        }
        update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });
        update({ sessionUpdate: "usage_update", used: 34200, size: 200000 });
        // a test finishes the prompt with end()
      }
    },
    onMessage: (fn) => {
      toClient = fn;
    },
    onClose: (fn) => {
      closed = fn;
    },
    close: () => closed(),
  };
  return {
    transport,
    got,
    replies,
    // an agent request the test makes up (fs/read_text_file, something unknown, ...); returns its id
    request: ask,
    end(stopReason = "end_turn") {
      if (prompting) {
        out({ id: prompting.id, result: { stopReason } });
        prompting = undefined;
      }
    },
    // a raw line from the agent, as is
    raw: (line: string) => queueMicrotask(() => toClient(line)),
    hangUp: () => queueMicrotask(() => closed()),
  };
}

// The coding agent (ACP): ask it, stop it, show its thread, start over.
import { backend } from "../../core/backend";
import { isVirtual } from "../../core/buffers";
import type { Command } from "../../core/commands";
import { DEFAULTS, loadSettings, parseSettings, settings } from "../../core/settings";
import { writeSettings } from "../../core/settingsJsonc";
import type { AskContext } from "../agent";
import type { Ctx } from "./context";

// What the user looks at: the selection, else the file and the cursor line. Nothing for a tab with no file.
function context(c: Ctx): AskContext | undefined {
  const path = c.ed.current()?.path;
  const v = c.ed.activeView();
  if (!path || !v || path.startsWith("/") || isVirtual(path)) {
    return undefined;
  }
  const { main } = v.state.selection;
  return {
    path,
    line: v.state.doc.lineAt(main.head).number,
    selection: main.empty ? undefined : v.state.sliceDoc(main.from, main.to),
  };
}

// The agents offered by <Space>Ia. Claude goes through Zed's adapter, OpenCode speaks ACP itself.
export const AGENTS = [
  { name: "Claude", command: DEFAULTS.agent.command },
  { name: "OpenCode", command: "opencode acp" },
];

// What the panel's header calls the agent in use.
export const agentName = (command: string) => AGENTS.find((a) => a.command === command)?.name ?? command.split(/\s+/)[0];

// Writes agent.command to settings.json (comments stay) and starts the next conversation with it.
async function chooseAgent(c: Ctx, command: string) {
  try {
    await backend.configFolder();
    const text = await backend.settings();
    const auth = settings().agent.auth;
    const next = writeSettings(text, { agent: { command, ...(auth !== "auto" && { auth }) } });
    parseSettings(next);
    await backend.saveSettings(text, next);
    loadSettings(next);
    await c.agent.reset();
    // also after a failed or idle one, so the new agent's models and modes show
    void c.agent.prepare();
    c.say(`Agent: ${command}`);
  } catch (e) {
    c.fail(`Agent: ${(e as Error).message}`);
  }
}

export function agentCommands(c: Ctx): Command[] {
  const ask = (text: string) => {
    const ctx = context(c);
    c.agentPanel.show();
    void c.agent.ask(text.trim(), ctx);
  };
  return [
    {
      id: "agent.ask",
      title: "Agent: ask (<Space>I, :Agent)",
      // with no text the panel opens and its question field takes the keys
      run: (arg) => (arg?.trim() ? ask(arg) : c.agentPanel.show()),
    },
    { id: "agent.cancel", title: "Agent: stop the answer (<Space>Ix)", run: () => c.agent.cancel() },
    {
      id: "agent.thread",
      title: "Agent: show or hide the panel (<Space>It)",
      run: () => c.agentPanel.toggle(),
    },
    {
      id: "agent.select",
      title: "Agent: choose which agent to talk to (<Space>Ia, :AgentSelect)",
      run() {
        const now = settings().agent.command;
        const items = [
          ...AGENTS.map((a) => ({ label: a.name, hint: a.command === now ? "in use" : a.command })),
          { label: "Custom command…", hint: AGENTS.some((a) => a.command === now) ? "" : "in use" },
        ];
        c.setPicker({
          title: "Agent",
          query: async (q) => items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())),
          pick(item) {
            const a = AGENTS.find((x) => x.name === item.label);
            if (a) {
              void chooseAgent(c, a.command);
            } else {
              c.prompt("Agent command (speaks ACP on stdio)", now, async (text) => {
                if (text.trim()) {
                  await chooseAgent(c, text.trim());
                }
              });
            }
          },
        });
      },
    },
    {
      id: "agent.option",
      title: "Agent: change model, effort or mode",
      run(id) {
        const o = c.agent.options.find((x) => x.id === id);
        if (!o) {
          return;
        }
        c.setPicker({
          title: o.name,
          query: async (q) =>
            o.options
              .filter((v) => v.name.toLowerCase().includes(q.toLowerCase()))
              .map((v) => ({
                label: v.name,
                hint: v.value === o.currentValue ? "in use" : (v.description ?? ""),
                value: v.value,
              })),
          pick(item) {
            const v = o.options.find((x) => x.name === item.label);
            if (v) {
              void c.agent.setOption(o.id, v.value);
            }
          },
        });
      },
    },
    {
      id: "agent.accept",
      title: "Agent: keep its edits (<Space>Iy, :AgentAccept)",
      run() {
        const n = c.agent.changed.length;
        c.agent.keep();
        c.say(n ? `Kept the agent's changes in ${n} file${n === 1 ? "" : "s"}, :w saves them` : "The agent has changed nothing");
      },
    },
    {
      id: "agent.mode",
      title: "Agent: next mode, ask / auto / plan (<Space>Ie, :AgentMode)",
      run() {
        const all = c.agent.modes;
        const next = all[(all.indexOf(c.agent.mode) + 1) % all.length];
        c.agentPanel.show();
        void c.agent.setMode(next);
        c.say(`Agent mode: ${next}`);
      },
    },
    {
      id: "agent.reject",
      title: "Agent: undo its edits (<Space>Il, :AgentReject)",
      run() {
        const n = c.agent.changed.length;
        const left = c.agent.undo();
        if (left.length) {
          c.fail(`Changed since the agent wrote, left as is: ${left.join(", ")} (undo there block by block, or keep)`);
        } else {
          c.say(n ? `Put ${n} file${n === 1 ? "" : "s"} back as before the agent` : "The agent has changed nothing");
        }
      },
    },
    {
      id: "agent.history",
      title: "Agent: earlier conversations (<Space>Ih, :AgentHistory)",
      run() {
        const all = c.agent.history();
        if (all.length === 0) {
          return c.say("No earlier conversations yet");
        }
        // the rows shown: two conversations can have the same title, so a pick goes by its row
        let rows = all;
        c.setPicker({
          title: "Conversations",
          query: async (q) => {
            rows = all.filter((s) => s.title.toLowerCase().includes(q.toLowerCase()));
            return rows.map((s) => ({
              label: s.title,
              hint: new Date(s.at).toLocaleString([], { dateStyle: "short", timeStyle: "short" }),
            }));
          },
          pick(_, i) {
            const s = rows[i];
            if (s) {
              c.agentPanel.show();
              void c.agent.open(s);
            }
          },
        });
      },
    },
    { id: "agent.reset", title: "Agent: new conversation (<Space>In)", run: () => void c.agent.reset() },
  ];
}

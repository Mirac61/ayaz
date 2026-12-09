// The coding agent (ACP): ask it, stop it, show its thread, start over.
import type { Command } from "../../core/commands";
import { isVirtual } from "../../core/buffers";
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

export function agentCommands(c: Ctx): Command[] {
  const ask = (text: string) => {
    const t = text.trim();
    if (!t) {
      return Promise.resolve();
    }
    const ctx = context(c);
    c.ed
      .showThread()
      .then(() => c.agent.ask(t, ctx))
      .catch((e) => c.fail(`Agent: ${(e as Error).message}`));
    return Promise.resolve();
  };
  return [
    {
      id: "agent.ask",
      title: "Agent: ask (<Space>I, :Agent)",
      run: (arg) => (arg?.trim() ? void ask(arg) : c.prompt("Ask the agent", "", ask)),
    },
    { id: "agent.cancel", title: "Agent: stop the answer (<Space>Ix)", run: () => c.agent.cancel() },
    { id: "agent.thread", title: "Agent: show the thread (<Space>It)", run: () => void c.ed.showThread() },
    { id: "agent.reset", title: "Agent: new conversation (<Space>In)", run: () => void c.agent.reset() },
  ];
}

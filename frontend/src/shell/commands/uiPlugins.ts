// UI plugins: what they may do to the app (the host of core/uiPlugins.ts) and the palette command that manages them.
import { backend } from "../../core/backend";
import type { Command, Commands } from "../../core/commands";
import type { UIHost, UIPlugin } from "../../core/uiPlugins";
import { errText, type Ctx } from "./context";

const RIGHTS: Record<string, string> = { "editor:read": "read the open file", "editor:write": "change the open file" };
const rights = (p: UIPlugin) => (p.permissions ?? []).map((r) => RIGHTS[r] ?? r).join(" and ") || "show its own panel";

export function uiPluginHost({ ed, say }: Ctx, commands: Commands, publish: () => void): UIHost {
  return {
    commands(cmds) {
      // "plugin." so a key for a removed plugin does not make keymap.json invalid
      const off = commands.register(...cmds.map((c) => ({ id: `plugin.ui:${c.id}`, title: c.title, run: c.run })));
      publish();
      return () => {
        off();
        publish();
      };
    },
    read() {
      const v = ed.activeView();
      if (!v) {
        return null;
      }
      const { from, to } = v.state.selection.main;
      return { path: ed.activePath() ?? "", text: v.state.doc.toString(), selection: v.state.sliceDoc(from, to) };
    },
    replaceSelection(text) {
      const v = ed.activeView();
      if (!v || v.state.readOnly) {
        throw new Error("no file open, or it is read-only");
      }
      v.dispatch({ ...v.state.replaceSelection(text), userEvent: "input" });
    },
    toast: say,
  };
}

export function uiPluginCommands({ fail, say, setPicker }: Ctx): Command[] {
  const report = (e: unknown) => fail(errText(e));
  const ask = (p: UIPlugin) =>
    setPicker({
      title: `Run the plugin ${p.name} ${p.version}? It may ${rights(p)}.`,
      footer: "Enter allows this version, Esc cancels",
      query: async () => [{ label: "Allow (asked again when the plugin changes)" }],
      pick: () => void backend.allowUIPlugin(p.id, p.hash).catch(report),
    });
  const install = (id: string) =>
    backend
      .installUIPlugin(id)
      .then(() => backend.uiPlugins())
      .then((list) => {
        const p = list.find((x) => x.id === id);
        if (p && !p.error && !p.allowed) {
          ask(p);
        }
      }, report);
  const manage = () =>
    setPicker({
      title: "UI plugins",
      footer: "Enter allows, stops or installs",
      query: async (q) => {
        const installed = await backend.uiPlugins();
        const offered = await backend.uiCatalog().catch(() => (say("The plugin catalogue cannot be reached"), []));
        const rows = [
          ...installed.map((p) => ({
            label: p.error ? `${p.id}: ${p.error}` : `${p.name} ${p.version}`,
            hint: p.allowed ? "running, Enter stops it" : "not allowed",
            action: { label: "Remove", run: () => backend.removeUIPlugin(p.id).catch(report) },
            run: () => void (p.error ? null : p.allowed ? backend.allowUIPlugin(p.id, "").catch(report) : ask(p)),
          })),
          ...offered
            .filter((e) => !installed.some((p) => p.id === e.id && p.version === e.version))
            .map((e) => ({
              label: `${e.name} ${e.version}`,
              hint: `install, by ${e.author}`,
              run: () => void install(e.id),
            })),
        ];
        return rows.filter((r) => r.label.toLowerCase().includes(q.toLowerCase()));
      },
      pick: (it) => (it as unknown as { run(): void }).run(),
    });
  return [{ id: "plugins.ui", title: "Plugins: Manage UI plugins", run: manage }];
}

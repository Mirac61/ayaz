// UI plugins: what they may do to the app (the host of core/uiPlugins.ts) and the palette command that manages them.
import { backend } from "../../core/backend";
import type { Command, Commands } from "../../core/commands";
import type { UIHost, UIPlugin } from "../../core/uiPlugins";
import { errText, type Ctx } from "./context";

const RIGHTS: Record<string, string> = { "editor:read": "read the open file", "editor:write": "change the open file" };
const rights = (p: UIPlugin) =>
  [...(p.permissions ?? []).map((r) => RIGHTS[r] ?? r), ...(p.styles ? ["restyle the app"] : [])].join(", ") ||
  "show its own panel";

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

export function uiPluginCommands({ fail, setPicker }: Ctx): Command[] {
  const report = (e: unknown) => fail(errText(e));
  // the rights come first: nothing a plugin names itself can push them out of sight
  const ask = (p: UIPlugin) =>
    setPicker({
      title: `Allow to ${rights(p)}? Plugin ${p.name} ${p.version}`,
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
  const match = (q: string) => (r: { label: string }) => r.label.toLowerCase().includes(q.toLowerCase());
  // Installed plugins need no network: stopping one works offline.
  const manage = () =>
    setPicker({
      title: "UI plugins",
      footer: "Enter allows or stops",
      query: async (q) => {
        try {
          return (await backend.uiPlugins())
            .map((p) => ({
              label: p.error ? `${p.id}: ${p.error}` : `${p.name} ${p.version}`,
              hint: p.error ? "error" : p.allowed ? "running, Enter stops it" : "not allowed",
              action: { label: "Remove", run: () => backend.removeUIPlugin(p.id).catch(report) },
              run: () => void (p.error ? null : p.allowed ? backend.allowUIPlugin(p.id, "").catch(report) : ask(p)),
            }))
            .filter(match(q));
        } catch (e) {
          report(e);
          return [];
        }
      },
      pick: (it) => (it as unknown as { run(): void }).run(),
    });
  const add = () => {
    // asked once per opening, not on every keystroke
    const catalogue = backend.uiCatalog().catch((e) => (report(e), []));
    setPicker({
      title: "Install a UI plugin",
      footer: "Enter installs, you are asked before it runs",
      query: async (q) =>
        (await catalogue)
          .map((e) => ({ label: `${e.name} ${e.version}`, hint: `by ${e.author}`, run: () => void install(e.id) }))
          .filter(match(q)),
      pick: (it) => (it as unknown as { run(): void }).run(),
    });
  };
  return [
    { id: "plugins.ui", title: "Plugins: Manage UI plugins", run: manage },
    { id: "plugins.ui.install", title: "Plugins: Install a UI plugin", run: add },
  ];
}

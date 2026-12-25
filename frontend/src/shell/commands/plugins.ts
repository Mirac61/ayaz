// The palette commands of the WebAssembly plugins (one, or those of its manifest): each gets the selection, or the whole file without one.
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { errText, type Ctx } from "./context";

export type PluginManifests = Awaited<ReturnType<typeof backend.pluginManifests>>;

export function pluginCommands({ ws, ed, say, fail, setPicker }: Ctx, manifests: PluginManifests): Command[] {
  const start = async (name: string, command: string) => {
    const v = ed.activeView();
    if (!v) {
      return fail("No file open");
    }
    const { doc, selection } = v.state;
    const { from, to } = selection.main.empty ? { from: 0, to: doc.length } : selection.main;
    try {
      const res = await backend.runPluginIn(ws.id, name, command, v.state.sliceDoc(from, to));
      if (res.needsRead) {
        return setPicker({
          title: `Let the plugin ${name} read every file in this folder?`,
          footer: "Enter allows it, Esc cancels",
          query: async () => [{ label: "Allow (asked again when the plugin changes)" }],
          pick: () =>
            void backend.allowPluginRead(ws.id, res.sum).then(
              () => start(name, command),
              (e) => fail(errText(e)),
            ),
        });
      }
      if (!res.replace) {
        return say(res.text);
      }
      // a view that is gone keeps its doc: writing to it would put this file's text into the one now in the pane
      if (v.state.readOnly || v.state.doc !== doc || ed.activeView() !== v) {
        return fail(`Plugin ${name}: the file is read-only or changed meanwhile`);
      }
      v.dispatch({ changes: { from, to, insert: res.text }, userEvent: "input" });
    } catch (e) {
      fail(errText(e));
    }
  };
  return Object.entries(manifests).flatMap(([name, m]) =>
    m?.commands?.length
      ? m.commands.map((c) => ({
          id: `plugin.${name}.${c.id}`,
          title: `Plugin: ${name}: ${c.title}`,
          run: () => start(name, c.id),
        }))
      : [{ id: `plugin.${name}`, title: `Plugin: ${name}`, run: () => start(name, "") }],
  );
}

// keymap.json may keep a key of a plugin that was removed; it must not make the whole file invalid.
export const isPluginCommand = (id: string) => id.startsWith("plugin.");

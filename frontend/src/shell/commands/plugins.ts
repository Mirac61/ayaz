// One palette command per WebAssembly plugin: it gets the selection, or the whole file without one.
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { errText, type Ctx } from "./context";

export function pluginCommands({ ed, say, fail }: Ctx, names: string[]): Command[] {
  return names.map((name) => ({
    id: `plugin.${name}`,
    title: `Plugin: ${name}`,
    async run() {
      const v = ed.activeView();
      if (!v) {
        return fail("No file open");
      }
      const { doc, selection } = v.state;
      const { from, to } = selection.main.empty ? { from: 0, to: doc.length } : selection.main;
      try {
        const res = await backend.runPlugin(name, v.state.sliceDoc(from, to));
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
    },
  }));
}

// keymap.json may keep a key of a plugin that was removed; it must not make the whole file invalid.
export const isPluginCommand = (id: string) => id.startsWith("plugin.");

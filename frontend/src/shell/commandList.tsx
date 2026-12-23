import { useMemo, useState } from "react";
import { baseKeymap, isMac, mergeKeymap, parseUserKeymap, withLeader } from "../core/keymap";
import { settings as currentSettings } from "../core/settings";
import { commandKeys, splitTitle } from "./commandText";
import { isPluginCommand } from "./commands/plugins";
import { EX } from "./exList";
import { KeyBinding } from "./KeyBinding";
import { fallbackCommands } from "./commandCatalogue";
import { publishedCommands, type CommandInfo } from "./recentCommands";

// The categories of the Commands page, by the first part of a command id; an id no category names lands under "Other".
const GROUPS: readonly [title: string, prefixes: string[]][] = [
  ["Files and search", ["file", "find", "folder", "tree", "harpoon", "buffer"]],
  ["Editor and code", ["editor", "lsp", "qf", "link", "md", "prose"]],
  ["Git", ["git"]],
  ["Run, test and debug", ["task", "test", "debug"]],
  ["Terminal", ["term"]],
  ["Agent", ["agent"]],
  ["App and settings", ["app", "ayaz", "settings", "keymap", "extensions"]],
  ["Window and view", ["window", "tab", "pane", "nav", "view", "theme", "browser"]],
];
const EX_GROUP = "Command line (:)";
const groupOf = (id: string) => GROUPS.find(([, prefixes]) => prefixes.includes(id.split(".")[0]))?.[0] ?? "Other";

// The commands a keymap.json may name, as the workbench publishes them; a fresh install uses the static catalogue.
export function knownCommands(): (id: string) => boolean {
  const ids = new Set(catalogue().map((c) => c.id));
  return (id) => ids.size === 0 || ids.has(id) || isPluginCommand(id);
}

// Settings can open from the start screen, before any workbench registered (and published) its commands.
let fallback: CommandInfo[] | null = null;
function catalogue(): CommandInfo[] {
  const published = publishedCommands();
  return published.length ? published : (fallback ??= fallbackCommands());
}

// Every command with its keys (the defaults plus keymap.json), then the ex lines; the filter matches all of it.
export function CommandList({ keymap }: { keymap: string }) {
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => {
    let user: ReturnType<typeof parseUserKeymap> = [];
    try {
      user = keymap ? parseUserKeymap(keymap, knownCommands()) : [];
    } catch {
      /* a broken or unknown keymap.json: the defaults still hold, the Keymaps page says why */
    }
    const defaults = baseKeymap(currentSettings().keymapPreset);
    const keys = withLeader(mergeKeymap(defaults, user), user);
    const commands = catalogue()
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((c) => ({
        id: c.id,
        title: splitTitle(c.title).name,
        group: groupOf(c.id),
        keys: commandKeys(
          c.title,
          keys.filter((k) => k.command === c.id).map((k) => k.keys),
          isMac,
          defaults.filter((b) => b.command === c.id).map((b) => b.keys),
        ),
      }));
    return [...commands, ...EX.map(([cmd, title]) => ({ id: `:${cmd}`, title, group: EX_GROUP, keys: [] }))];
  }, [keymap, currentSettings().keymapPreset]);
  // The literal query matches titles and ids; only the key column reads "space" as ␣, so "lsp.workspaceSymbols" works.
  const raw = filter.trim().toLowerCase();
  const q = raw.replace(/space/g, "␣");
  const found = rows.filter((r) => {
    const name = `${r.title} ${r.id}`.toLowerCase();
    return name.includes(raw) || `${name} ${r.keys.join(" ")}`.toLowerCase().includes(q);
  });
  return (
    <div className="settings-commands">
      <div className="set-control">
        <input
          type="text"
          aria-label="Filter commands"
          placeholder="Filter by name, id or keys"
          value={filter}
          spellCheck={false}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {[...GROUPS.map(([title]) => title), "Other", EX_GROUP].map((group) => {
        const own = found.filter((r) => r.group === group);
        return (
          own.length > 0 && (
            <section key={group}>
              <h2>{group}</h2>
              <ul className="settings-group" aria-label={group}>
                {own.map((r) => (
                  <li key={r.id} className="set-command">
                    <div className="set-copy">
                      <div className="set-label">{r.title}</div>
                      <div className="set-hint">{r.id}</div>
                    </div>
                    <div className="set-keys">
                      {r.keys.map((k) => (
                        <KeyBinding key={k} keys={k} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
      {!found.length && <p className="set-hint">No command matches.</p>}
    </div>
  );
}

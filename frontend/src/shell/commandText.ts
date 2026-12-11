// How a command reads in the palette and on the Commands page: the name alone, its keys beside it.
import { parseKeys } from "../core/keymap";

// Titles carry their keys in a trailing "(<Space>I, :Agent)". Other parentheses are part of the name.
export function splitTitle(title: string): { name: string; typed: string[] } {
  const m = /^(.*?)\s*\(((?:<|:)[^()]*)\)$/.exec(title);
  const typed = m?.[2].split(", ") ?? [];
  return m && typed.every((t) => /^[<:]/.test(t)) ? { name: m[1], typed } : { name: title, typed: [] };
}

const MAC_MODS: Record<string, string> = { C: "⌃", A: "⌥", S: "⇧", D: "⌘" };
const MODS: Record<string, string> = { C: "Ctrl+", A: "Alt+", S: "Shift+", D: "Super+" };

// A chord reads like a menu shortcut ("⇧⌘P", "Ctrl+S"), a Vim sequence like its keys ("Space f f").
export function prettyKeys(keys: string, mac: boolean): string {
  return parseKeys(keys)
    .map((token) => {
      const m = /^<((?:[CASD]-)+)(.+)>$/.exec(token);
      if (!m) {
        return token === "<Space>" ? "␣" : token.replace(/^<(.+)>$/, "$1");
      }
      const mods = m[1].split("-").filter(Boolean);
      return mods.map((x) => (mac ? MAC_MODS : MODS)[x]).join("") + (m[2].length === 1 ? m[2].toUpperCase() : m[2]);
    })
    .join(" ");
}

// Everything that runs a command: the keymap's bindings first, then what only the title names (ex lines, local keys).
// controlled: the default keys of this command. A key a user keymap removed or moved must not come back from the title.
export function commandKeys(title: string, bound: readonly string[], mac: boolean, controlled: readonly string[] = []): string[] {
  const { typed } = splitTitle(title);
  const blocked = new Set(controlled.map((k) => prettyKeys(k, mac)));
  return [
    ...new Set(
      [...bound, ...typed.filter((k) => k.startsWith(":") || !blocked.has(prettyKeys(k, mac)))].map((k) =>
        k.startsWith(":") ? k : prettyKeys(k, mac),
      ),
    ),
  ];
}

// A shortcut is an F-key, a ⌘/Super/Alt chord (or a sequence starting with one) or a single modifier chord; everything
// else (leader sequences, "⌃W h", ":" lines) is typed Vim.
const isChord = (key: string) =>
  /^(F\d|[⌃⌥⇧]*⌘.|(Super|Alt)\+)/.test(key) || (!key.includes(" ") && /^([⌃⌥⇧]|(Ctrl|Shift)\+)./.test(key));

// The one binding a palette row shows: the Vim one with Vim mode on, the shortcut without it, else whatever there is.
export const mainKey = (keys: readonly string[], vim: boolean) => keys.find((k) => isChord(k) !== vim) ?? keys[0];

// The shortcut a command palette row shows: its effective bindings, with the command's defaults passed as controlled so
// a key that keymap.json removed does not come back from the title.
export function paletteKey(
  title: string,
  id: string,
  bindings: readonly { command: string; keys: string }[],
  defaults: readonly { command: string; keys: string }[],
  mac: boolean,
  vim: boolean,
): string | undefined {
  const keys = (list: readonly { command: string; keys: string }[]) => list.filter((b) => b.command === id).map((b) => b.keys);
  return mainKey(commandKeys(title, keys(bindings), mac, keys(defaults)), vim);
}

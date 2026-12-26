// The command palette's last picks, most recent first, so an empty palette starts with what you used (all windows share it).
const KEY = "ayaz.recentCommands";
const MAX = 6;

// Moves title to the front of a list, once, cut to MAX.
export const touch = (list: string[], title: string) => [title, ...list.filter((t) => t !== title)].slice(0, MAX);

export function recentCommands(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((t) => typeof t === "string") : [];
  } catch {
    return []; // storage blocked or corrupt
  }
}

export function rememberCommand(title: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(touch(recentCommands(), title)));
  } catch {
    /* a convenience */
  }
}

// The registered commands live in the workbench; Settings can show without one (start page) and reads them from here.
const ALL = "ayaz.commands";

export type CommandInfo = { id: string; title: string };

export function publishCommands(list: readonly CommandInfo[]) {
  try {
    localStorage.setItem(ALL, JSON.stringify(list.map(({ id, title }) => ({ id, title }))));
  } catch {
    /* a convenience */
  }
}

export function publishedCommands(): CommandInfo[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ALL) ?? "[]");
    return Array.isArray(v) ? v.filter((c) => typeof c?.id === "string" && typeof c.title === "string") : [];
  } catch {
    return [];
  }
}

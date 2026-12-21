import { commandIcon } from "../theme/icons";
import type { Item } from "./Picker";
import { touch } from "./recentCommands";

const icon = commandIcon("term.ex");

// The ex lines worth suggesting in the palette's ":" mode. A "!" variant is named in the text, not listed twice.
export const EX: [cmd: string, desc: string][] = [
  ["w", "Save the file (w! forces)"],
  ["wa", "Save all modified files"],
  ["q", "Close the tab or window (q! discards)"],
  ["qa", "Quit all windows (qa! discards)"],
  ["wq", "Save and close"],
  ["wqa", "Save all and quit"],
  ["e", "Open a file: :e path"],
  ["b", "Switch buffer: :b name"],
  ["bd", "Close the buffer"],
  ["sp", "Split horizontally"],
  ["vsp", "Split vertically"],
  ["s/", "Substitute on this line: :s/old/new/g"],
  ["%s/", "Substitute in the file: :%s/old/new/g"],
  ["set number", "Show line numbers"],
  ["set nonumber", "Hide line numbers"],
  ["set wrap", "Wrap long lines"],
  ["set nowrap", "Do not wrap long lines"],
  ["noh", "Clear search highlighting"],
  ["retab", "Rewrite the tabs of the file (retab! for spaces too)"],
  ["checkupdate", "Check for Ayaz updates"],
  ["help", "Show key bindings"],
  ["messages", "Show the messages that faded"],
];

// The rows for a palette query that starts with ":": the line as typed first (it runs as is), then the known lines it prefixes.
// A bare ":" shows only the few lines used all the time; typing narrows the full list.
const FIRST = ["w", "q", "wq", "wa", "%s/", "set number", "set wrap"];

// The lines you ran last, most recent first, shared by all windows. What arrow-up did in the old ":" line.
const KEY = "ayaz.recentEx";

export function recentEx(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((t) => typeof t === "string") : [];
  } catch {
    return [];
  }
}

export function rememberEx(line: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(touch(recentEx(), line)));
  } catch {
    /* a convenience */
  }
}

// Incomplete prefixes fill the input instead of firing an empty/repeat command when chosen from the list.
const FILL: Record<string, string> = {
  b: ":b ",
  "s/": ":s/",
  "%s/": ":%s/",
};

export function exItems(q: string): Item[] {
  const line = q.slice(1).trim();
  const known = EX.filter(([cmd]) => cmd.startsWith(line.toLowerCase())).map(([cmd, desc]): Item => ({
    label: `:${cmd}`,
    ...(FILL[cmd] ? { fill: FILL[cmd] } : {}),
    icon,
    hint: desc,
  }));
  if (!line) {
    const used = recentEx().map((l) => ({ label: `:${l}`, icon, hint: "Recent" }));
    const starter = known.filter((i) => FIRST.includes(i.label.slice(1)) && !used.some((u) => u.label === i.label));
    return [...used, ...starter].slice(0, 7);
  }
  if (EX.some(([cmd]) => cmd === line)) {
    return known;
  }
  return [{ label: `:${line}`, icon, hint: "Run" }, ...known];
}

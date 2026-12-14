import { backend } from "../core/backend";
import { DEFAULTS, loadSettings, parseSettings, type Settings } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";

// What the first-start page asks. Every field is a value of settings.json.
export interface SetupChoice {
  theme: string;
  preset: Settings["keymapPreset"];
  vim: boolean;
  // "" is the built-in monospace font
  font: string;
  fontSize: number;
  formatOnSave: boolean;
}

// The dark built-ins; the rest (light ones, Nord, ...) stay in Settings > Themes.
export const SETUP_THEMES = ["frostnacht", "graphite", "kanagawa", "tokyo-night", "catppuccin-mocha", "gruvbox-dark"];

// Coding fonts offered when they are installed; "" (built-in) is always there. Each entry lists the family names one font
// goes by: the plain one, then the Nerd Font patch (the font a developer usually has installed under another name).
export const SETUP_FONTS: string[][] = [
  ["JetBrains Mono", "JetBrainsMono Nerd Font"],
  ["Fira Code", "FiraCode Nerd Font"],
  ["Cascadia Code", "CaskaydiaCove Nerd Font"],
  ["Source Code Pro", "SauceCodePro Nerd Font"],
  ["IBM Plex Mono", "BlexMono Nerd Font"],
  ["Geist Mono", "GeistMono Nerd Font"],
  ["Hack", "Hack Nerd Font"],
];

export const FONT_SIZE = { min: 6, max: 48 };

// What the page shows first: today's settings. vim comes from the editor: a :set vim / <Space>uv override wins over
// the file.
export function initialSetup(s: Settings, vim: boolean): SetupChoice {
  return {
    theme: s.theme,
    preset: s.keymapPreset,
    vim,
    font: s.font,
    fontSize: s.fontSize,
    formatOnSave: s.formatOnSave,
  };
}

const FIELDS = {
  theme: "theme",
  preset: "keymapPreset",
  font: "font",
  fontSize: "fontSize",
  formatOnSave: "formatOnSave",
} as const satisfies Partial<Record<keyof SetupChoice, keyof Settings>>;

// The settings.json edits: only what changed on the page since it opened (a file edited meanwhile keeps the rest), and a
// value back at its default removes its line. vim and onboarded are always the page's answer.
export function setupChanges(start: SetupChoice, c: SetupChoice): Record<string, unknown> {
  const out: Record<string, unknown> = { onboarded: true, vim: c.vim };
  for (const [field, key] of Object.entries(FIELDS) as [keyof typeof FIELDS, (typeof FIELDS)[keyof typeof FIELDS]][]) {
    if (c[field] !== start[field]) {
      out[key] = c[field] === DEFAULTS[key] ? undefined : c[field];
    }
  }
  return out;
}

// Writes the answer of the first-start page to settings.json (comments stay) and applies it.
export async function finishSetup(c: SetupChoice, start: SetupChoice): Promise<void> {
  // creates the explained file if there is none
  await backend.configFolder();
  const text = await backend.settings();
  const next = writeSettings(text, setupChanges(start, c));
  parseSettings(next);
  await backend.saveSettings(text, next);
  loadSettings(next);
}

import { backend } from "../core/backend";
import { DEFAULTS, loadSettings, parseSettings, type Settings } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";

// What the first-start page asks. Every field is a value of settings.json.
export interface SetupChoice {
  theme: string;
  preset: Settings["keymapPreset"];
  vim: boolean;
  font: string; // "" is the built-in monospace font
  fontSize: number;
  formatOnSave: boolean;
  agent: string; // agent.command
}

// The dark built-ins; the rest (light ones, Nord, ...) stay in Settings > Themes.
export const SETUP_THEMES = ["frostnacht", "graphite", "kanagawa", "tokyo-night", "catppuccin-mocha", "gruvbox-dark"];

// Coding fonts offered when they are installed; "" (built-in) is always there.
export const SETUP_FONTS = ["JetBrains Mono", "Fira Code", "Cascadia Code", "Source Code Pro", "IBM Plex Mono", "Hack"];

export const FONT_SIZE = { min: 6, max: 48 };

// What the page shows first: today's settings, so Finish with no change of mind writes nothing but "onboarded" and
// "vim". vim comes from the editor: a :set vim / <Space>uv override wins over the file.
export function initialSetup(s: Settings, vim: boolean): SetupChoice {
  return {
    theme: s.theme,
    preset: s.keymapPreset,
    vim,
    font: s.font,
    fontSize: s.fontSize,
    formatOnSave: s.formatOnSave,
    agent: s.agent.command,
  };
}

// The settings.json edits for a choice: only what differs from today; a value back at its default removes its line.
export function setupChanges(s: Settings, c: SetupChoice): Record<string, unknown> {
  const out: Record<string, unknown> = { onboarded: true };
  const put = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    if (value !== s[key]) {
      out[key] = value === DEFAULTS[key] ? undefined : value;
    }
  };
  put("theme", c.theme);
  put("keymapPreset", c.preset);
  put("font", c.font);
  put("fontSize", c.fontSize);
  put("formatOnSave", c.formatOnSave);
  // always written: the page's answer is what the file says from now on, not an older override
  out.vim = c.vim;
  if (c.agent !== s.agent.command) {
    out.agent = { command: c.agent, ...(s.agent.auth !== "auto" && { auth: s.agent.auth }) };
  }
  return out;
}

// Writes the answer of the first-start page to settings.json (comments stay) and applies it.
export async function finishSetup(c: SetupChoice, s: Settings): Promise<void> {
  // creates the explained file if there is none
  await backend.configFolder();
  const text = await backend.settings();
  const next = writeSettings(text, setupChanges(s, c));
  parseSettings(next);
  await backend.saveSettings(text, next);
  loadSettings(next);
}

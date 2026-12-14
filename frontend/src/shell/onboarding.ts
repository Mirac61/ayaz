import { backend } from "../core/backend";
import { loadSettings, parseSettings } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";

// Writes the answer of the start page's keys question to settings.json (comments stay) and applies it. Standard keys
// come with VS Code's chords.
export async function chooseKeys(vim: boolean): Promise<void> {
  // creates the explained file if there is none
  await backend.configFolder();
  const text = await backend.settings();
  const next = writeSettings(text, { vim, onboarded: true, ...(!vim && { keymapPreset: "vscode" }) });
  parseSettings(next);
  await backend.saveSettings(text, next);
  loadSettings(next);
}

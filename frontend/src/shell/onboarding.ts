import { backend } from "../core/backend";
import { loadSettings, parseSettings } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";

export type KeyChoice = "vscode" | "vim" | "plain";

// What the first-start page offers, and what each answer writes into settings.json.
export const KEY_CHOICES: {
  id: KeyChoice;
  name: string;
  text: string;
  samples: [string, string][];
  vim: boolean;
  preset: "default" | "vscode";
}[] = [
  {
    id: "vscode",
    name: "VS Code",
    text: "Type like in any editor, with VS Code's shortcuts.",
    samples: [
      ["Mod P", "open a file"],
      ["Ctrl `", "terminal"],
    ],
    vim: false,
    preset: "vscode",
  },
  {
    id: "vim",
    name: "Vim / Neovim",
    text: "Modal editing as in Neovim, with Space as the leader key.",
    samples: [
      ["Space f f", "open a file"],
      ["Space f k", "commands"],
    ],
    vim: true,
    preset: "default",
  },
  {
    id: "plain",
    name: "Plain",
    text: "Type like in any editor, with Ayaz's own shortcuts only.",
    samples: [
      ["Mod P", "open a file"],
      ["Mod J", "terminal"],
    ],
    vim: false,
    preset: "default",
  },
];

// Writes the answer of the first-start page to settings.json (comments stay) and applies it.
export async function chooseKeys(choice: KeyChoice): Promise<void> {
  const k = KEY_CHOICES.find((c) => c.id === choice)!;
  // creates the explained file if there is none
  await backend.configFolder();
  const text = await backend.settings();
  const next = writeSettings(text, { vim: k.vim, keymapPreset: k.preset === "default" ? undefined : k.preset, onboarded: true });
  parseSettings(next);
  await backend.saveSettings(text, next);
  loadSettings(next);
}

// The tile that matches what settings.json says today, so "Finish" with no change of mind changes nothing.
export function initialChoice(s: { vim: boolean; keymapPreset: string }): KeyChoice {
  return s.vim ? "vim" : s.keymapPreset === "vscode" ? "vscode" : "plain";
}

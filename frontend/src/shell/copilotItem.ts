import type { CopilotState } from "../editor/copilot";

// What the Copilot item says and what a click does, by state: install help, sign in, or the settings (to turn it off).
const COPILOT: Record<CopilotState, { label: string; tip: string; run: string }> = {
  unknown: { label: "copilot", tip: "Copilot: starts with the first suggestion. Click opens Settings", run: "settings.open" },
  "not-installed": {
    label: "copilot: not installed",
    tip: "copilot-language-server not found in PATH: npm i -g @github/copilot-language-server",
    run: "find.commands",
  },
  "signed-out": { label: "copilot: signed out", tip: "Copilot: click to sign in", run: "copilot.signIn" },
  "signed-in": {
    label: "copilot: signed in",
    tip: "Copilot is on. Click opens Settings (Editing), where ghost completion is switched off",
    run: "settings.open",
  },
};

// The status line item for the current state; null while ghost completion is off or another provider is chosen.
export function copilotItem(ghost: { enabled: boolean; provider: string }, state: CopilotState) {
  return ghost.enabled && ghost.provider === "copilot" ? COPILOT[state] : null;
}

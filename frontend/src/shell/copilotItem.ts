import type { CopilotInfo } from "../editor/copilot";

export interface CopilotStatusItem {
  label: string;
  tip: string;
  run: string;
}

// The status line item for Copilot: silent once signed in (or while checking at startup), and only shown when
// action is needed — missing binary, signed out, or waiting for a GitHub device code.
export function copilotItem(ghost: { enabled: boolean; provider: string }, info: CopilotInfo): CopilotStatusItem | null {
  if (!ghost.enabled || ghost.provider !== "copilot") {
    return null;
  }
  if (info.state === "not-installed") {
    return {
      label: "copilot: not installed",
      tip: "copilot-language-server not found in PATH: npm i -g @github/copilot-language-server",
      run: "find.commands",
    };
  }
  if (info.state === "signed-out") {
    if (info.code) {
      return {
        label: `copilot: ${info.code}`,
        tip: `Copilot device code ${info.code} — click to show sign-in dialog`,
        run: "copilot.signIn",
      };
    }
    return {
      label: "copilot: sign in",
      tip: "GitHub Copilot is signed out — click to sign in",
      run: "copilot.signIn",
    };
  }
  return null;
}

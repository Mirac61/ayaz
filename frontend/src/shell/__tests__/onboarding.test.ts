import { beforeEach, expect, it, vi } from "vitest";
import template from "../../../../app/settings.default.json?raw";

const disk = { text: "" };
vi.mock("../../core/backend", () => ({
  backend: {
    configFolder: vi.fn(async () => {}),
    settings: vi.fn(async () => disk.text),
    saveSettings: vi.fn(async (was: string, text: string) => {
      if (was !== disk.text) {
        throw new Error("settings.json changed");
      }
      disk.text = text;
    }),
  },
}));

import { loadSettings, settings } from "../../core/settings";
import { finishSetup, initialSetup, setupChanges } from "../onboarding";
import { needsOnboarding } from "../startPage";

beforeEach(() => {
  disk.text = template;
  loadSettings(template);
});

const pick = (part = {}) => ({ ...initialSetup(settings(), true), ...part });

it("Finish with nothing changed writes only the answer: onboarded and vim; comments stay", async () => {
  expect(needsOnboarding(settings())).toBe(true);
  await finishSetup(pick(), settings());
  expect(disk.text).toContain("// Enable Vim modal editing.");
  expect(disk.text).toMatch(/"onboarded": true/);
  expect(disk.text).toMatch(/"vim": true/);
  expect(setupChanges(settings(), pick())).toEqual({ onboarded: true, vim: true });
  expect(needsOnboarding(settings())).toBe(false);
});

it("VS Code shortcuts with Vim on: both are kept, they no longer exclude each other", async () => {
  await finishSetup(pick({ preset: "vscode", vim: true }), settings());
  expect(settings().keymapPreset).toBe("vscode");
  expect(settings().vim).toBe(true);
});

it("theme, font, size, format on save and agent land in settings.json and apply at once", async () => {
  await finishSetup(
    pick({ theme: "kanagawa", font: "JetBrains Mono", fontSize: 15, formatOnSave: true, agent: "opencode acp", vim: false }),
    settings(),
  );
  const s = settings();
  expect([s.theme, s.font, s.fontSize, s.formatOnSave, s.agent.command, s.vim]).toEqual([
    "kanagawa",
    "JetBrains Mono",
    15,
    true,
    "opencode acp",
    false,
  ]);
});

it("a value set back to its default removes the line instead of writing the default", () => {
  loadSettings('{ "theme": "kanagawa", "keymapPreset": "vscode", "fontSize": 15 }');
  const changes = setupChanges(settings(), pick({ theme: "frostnacht", preset: "default", fontSize: 13 }));
  expect(changes).toMatchObject({ onboarded: true });
  expect("theme" in changes && changes.theme).toBeUndefined();
  expect("keymapPreset" in changes && changes.keymapPreset).toBeUndefined();
  expect("fontSize" in changes && changes.fontSize).toBeUndefined();
  expect(Object.keys(changes).sort()).toEqual(["fontSize", "keymapPreset", "onboarded", "theme", "vim"]);
});

it("a changed agent keeps the sign-in way chosen before", () => {
  loadSettings('{ "agent": { "command": "npx -y @agentclientprotocol/claude-agent-acp", "auth": "login" } }');
  expect(setupChanges(settings(), pick({ agent: "opencode acp" })).agent).toEqual({ command: "opencode acp", auth: "login" });
});

it("a settings.json that changed meanwhile is not overwritten", async () => {
  const { backend } = await import("../../core/backend");
  vi.mocked(backend.settings).mockResolvedValueOnce("{}");
  await expect(finishSetup(pick({ vim: false }), settings())).rejects.toThrow("changed");
  expect(disk.text).toBe(template);
});

it("the page starts from today's settings and the editor's vim state", () => {
  loadSettings('{ "theme": "nord", "keymapPreset": "vscode", "fontSize": 16 }');
  expect(initialSetup(settings(), false)).toMatchObject({ theme: "nord", preset: "vscode", fontSize: 16, vim: false });
});

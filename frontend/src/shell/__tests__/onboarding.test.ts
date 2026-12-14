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

import { DEFAULTS, loadSettings, settings } from "../../core/settings";
import { finishSetup, initialSetup, setupChanges } from "../onboarding";
import { needsOnboarding } from "../startPage";

beforeEach(() => {
  disk.text = template;
  loadSettings(template);
});

const start = () => initialSetup(settings(), true);
const pick = (part = {}) => ({ ...start(), ...part });

it("Finish with nothing changed writes only the answer: onboarded and vim; comments stay", async () => {
  expect(needsOnboarding(settings())).toBe(true);
  expect(setupChanges(start(), pick(), "auto")).toEqual({ onboarded: true, vim: true });
  await finishSetup(pick(), start());
  expect(disk.text).toContain("// Enable Vim modal editing.");
  expect(disk.text).toMatch(/"onboarded": true/);
  expect(disk.text).toMatch(/"vim": true/);
  expect(needsOnboarding(settings())).toBe(false);
});

it("VS Code shortcuts with Vim on: both are kept, they no longer exclude each other", async () => {
  await finishSetup(pick({ preset: "vscode", vim: true }), start());
  expect(settings().keymapPreset).toBe("vscode");
  expect(settings().vim).toBe(true);
});

it("theme, font, size, format on save and agent land in settings.json and apply at once", async () => {
  await finishSetup(
    pick({ theme: "kanagawa", font: "JetBrains Mono", fontSize: 15, formatOnSave: true, agent: "opencode acp", vim: false }),
    start(),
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
  loadSettings('{ "theme": "kanagawa", "keymapPreset": "vscode", "fontSize": 15, "agent": { "command": "opencode acp" } }');
  const changes = setupChanges(
    start(),
    pick({ theme: "frostnacht", preset: "default", fontSize: 13, agent: DEFAULTS.agent.command }),
    "auto",
  );
  expect(Object.keys(changes).sort()).toEqual(["agent", "fontSize", "keymapPreset", "onboarded", "theme", "vim"]);
  expect([changes.theme, changes.keymapPreset, changes.fontSize, changes.agent]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

it("a changed agent keeps the sign-in way chosen before", () => {
  expect(setupChanges(start(), pick({ agent: "opencode acp" }), "login").agent).toEqual({
    command: "opencode acp",
    auth: "login",
  });
});

it("a field the page did not touch keeps what settings.json says now, even if the file changed meanwhile", async () => {
  const opened = start();
  // another editor writes a theme while the page is open
  disk.text = template.replace(/"theme": "[^"]*"/, '"theme": "nord"');
  expect(disk.text).toContain('"theme": "nord"');
  loadSettings(disk.text);
  await finishSetup({ ...opened, fontSize: 15 }, opened);
  expect(settings().theme).toBe("nord");
  expect(settings().fontSize).toBe(15);
});

it("a settings.json that changed meanwhile is not overwritten", async () => {
  const { backend } = await import("../../core/backend");
  vi.mocked(backend.settings).mockResolvedValueOnce("{}");
  await expect(finishSetup(pick({ vim: false }), start())).rejects.toThrow("changed");
  expect(disk.text).toBe(template);
});

it("the page starts from today's settings and the editor's vim state", () => {
  loadSettings('{ "theme": "nord", "keymapPreset": "vscode", "fontSize": 16 }');
  expect(initialSetup(settings(), false)).toMatchObject({ theme: "nord", preset: "vscode", fontSize: 16, vim: false });
});

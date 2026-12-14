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
import { chooseKeys, initialChoice } from "../onboarding";
import { needsOnboarding } from "../startPage";

beforeEach(() => {
  disk.text = template;
  loadSettings(template);
});

it("VS Code: vim off, the vscode preset, onboarded; comments stay; applied at once", async () => {
  expect(needsOnboarding(settings())).toBe(true);
  await chooseKeys("vscode");
  expect(disk.text).toContain("// Enable Vim modal editing.");
  expect(disk.text).toMatch(/"vim": false/);
  expect(disk.text).toMatch(/"onboarded": true/);
  expect(settings().vim).toBe(false);
  // standard keys come with VS Code's chords
  expect(settings().keymapPreset).toBe("vscode");
  expect(needsOnboarding(settings())).toBe(false);
});

it("Vim / Neovim: vim stays on, no preset, the question is answered", async () => {
  await chooseKeys("vim");
  expect(disk.text).toContain("// Enable Vim modal editing.");
  expect(disk.text).toMatch(/"vim": true/);
  expect(disk.text).toMatch(/"onboarded": true/);
  expect(settings().vim).toBe(true);
  expect(settings().keymapPreset).toBe("default");
  expect(needsOnboarding(settings())).toBe(false);
});

it("a settings.json that changed meanwhile is not overwritten", async () => {
  const { backend } = await import("../../core/backend");
  vi.mocked(backend.settings).mockResolvedValueOnce("{}");
  await expect(chooseKeys("plain")).rejects.toThrow("changed");
  expect(disk.text).toBe(template);
});

it("Plain: vim off and no preset, even after VS Code was chosen before", async () => {
  await chooseKeys("vscode");
  await chooseKeys("plain");
  expect(settings().vim).toBe(false);
  expect(settings().keymapPreset).toBe("default");
  expect(disk.text).not.toMatch(/"keymapPreset": "vscode"/);
});

it("the page starts on the tile that matches settings.json", () => {
  expect(initialChoice({ vim: true, keymapPreset: "default" })).toBe("vim");
  expect(initialChoice({ vim: true, keymapPreset: "vscode" })).toBe("vim");
  expect(initialChoice({ vim: false, keymapPreset: "vscode" })).toBe("vscode");
  expect(initialChoice({ vim: false, keymapPreset: "default" })).toBe("plain");
});

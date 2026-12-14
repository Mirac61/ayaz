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
import { chooseKeys } from "../onboarding";
import { needsOnboarding } from "../startPage";

beforeEach(() => {
  disk.text = template;
  loadSettings(template);
});

it("standard keys: writes vim false and onboarded, keeps the comments, applies it", async () => {
  expect(needsOnboarding(settings())).toBe(true);
  await chooseKeys(false);
  expect(disk.text).toContain("// Enable Vim modal editing.");
  expect(disk.text).toMatch(/"vim": false/);
  expect(disk.text).toMatch(/"onboarded": true/);
  expect(settings().vim).toBe(false);
  // standard keys come with VS Code's chords
  expect(settings().keymapPreset).toBe("vscode");
  expect(needsOnboarding(settings())).toBe(false);
});

it("vim keys: vim stays on, the question is answered", async () => {
  await chooseKeys(true);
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
  await expect(chooseKeys(false)).rejects.toThrow("changed");
  expect(disk.text).toBe(template);
});

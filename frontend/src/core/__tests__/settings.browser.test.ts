import { expect, test, vi } from "vitest";
import { backend } from "../backend";
import { isVim, loadSettings, setVim } from "../settings";

test('the vim toggle holds across settings saves until settings.json changes "vim"', () => {
  localStorage.clear();
  loadSettings('{"vim": true}');
  setVim(false);
  loadSettings('{"vim": true, "fontSize": 15}'); // an unrelated save keeps the toggle
  expect(isVim()).toBe(false);
  loadSettings('{"vim": false}'); // settings.json changed "vim": the toggle is dropped
  expect(isVim()).toBe(false);
  loadSettings('{"vim": true}');
  expect(isVim()).toBe(true); // the setting takes effect again instead of the old toggle
});

test('"ligatures" sets --editor-ligatures', () => {
  const ligatures = () => document.documentElement.style.getPropertyValue("--editor-ligatures");
  loadSettings('{"ligatures": false}');
  expect(ligatures()).toBe("none");
  loadSettings('{"ligatures": true}');
  expect(ligatures()).toBe("normal");
  loadSettings("");
  expect(ligatures()).toBe("normal");
});

// The window appearance boundary: Follow system must leave it cleared so WebKit tracks the desktop, an explicit
// theme pins Aqua or DarkAqua, and the paint decides which from the theme it just applied.
test("the window appearance: null while following the system, the theme's tone otherwise", () => {
  const calls: (boolean | null)[] = [];
  const spy = vi.spyOn(backend, "setAppearance").mockImplementation(async (light) => {
    calls.push(light);
  });
  try {
    loadSettings('{"themeFollowsSystem": true, "themeLight": "paper", "themeDark": "frostnacht"}');
    expect(calls[calls.length - 1]).toBeNull();

    loadSettings('{"themeFollowsSystem": false, "theme": "paper"}'); // a light theme pins the light appearance
    expect(calls[calls.length - 1]).toBe(true);

    loadSettings('{"themeFollowsSystem": false, "theme": "frostnacht"}'); // a dark theme pins the dark one
    expect(calls[calls.length - 1]).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

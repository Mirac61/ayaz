import { expect, test } from "vitest";
import { serverFor } from "../../lang/registry";
import { activeIconPack } from "../../theme/iconPacks";
import {
  availableThemes,
  DEFAULTS,
  fileSettings,
  loadSettings,
  parseSettings,
  restoreThemeOverride,
  setIconPacks,
  setThemeOverride,
  setThemePacks,
  settings,
  settingsError,
  themeList,
  themeName,
  themeOverride,
  themeSpecs,
} from "../settings";
import template from "../../../../app/settings.default.json?raw";
import { setLanguagePacks } from "../../lang/packs";
import { NATIVE_PACKS } from "../../lang/__tests__/nativePacks";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);

test("defaults: Go indents with tabs and formats on save, Markdown wraps", () => {
  expect(fileSettings("a/main.go", DEFAULTS)).toEqual({ tabWidth: 4, tabs: true, wrap: false, formatOnSave: true });
  expect(fileSettings("README.md", DEFAULTS).wrap).toBe(true);
  expect(fileSettings("x.ts", DEFAULTS)).toEqual({ tabWidth: 4, tabs: false, wrap: false, formatOnSave: false });
  expect(fileSettings(null, DEFAULTS).tabWidth).toBe(4);
});

test("defaults: shell, Python and Lua have a formatter but format on save only when asked", () => {
  expect(fileSettings("a.sh", DEFAULTS)).toMatchObject({ formatOnSave: false, formatter: "shfmt" });
  expect(fileSettings("a.py", DEFAULTS).formatter).toBe("ruff format --stdin-filename ${file} -");
  expect(fileSettings("a.lua", DEFAULTS).formatter).toBe("stylua -");
  expect(fileSettings("a.zsh", DEFAULTS).formatter).toBeUndefined();
});

test("a language formatter beats the global one, like resolveFormatter in Go", () => {
  const s = { ...DEFAULTS, formatter: "prettier --stdin-filepath ${file}" };
  expect(fileSettings("a.py", s).formatter).toBe("ruff format --stdin-filename ${file} -");
  expect(fileSettings("a.lua", s).formatter).toBe("stylua -");
  expect(fileSettings("a.ts", s).formatter).toBe("prettier --stdin-filepath ${file}");
  const o = { ...s, languages: { ...s.languages, py: { formatter: "black -" } } };
  expect(fileSettings("a.py", o).formatter).toBe("black -");
});

test("defaults: C and C++ enable formatOnSave with clang-format, overridable per language", () => {
  for (const f of ["main.c", "a.h", "b.cc", "c.cpp", "d.cxx", "e.hh", "f.hpp", "g.hxx"]) {
    expect(fileSettings(f, DEFAULTS)).toEqual({
      tabWidth: 4,
      tabs: false,
      wrap: false,
      formatOnSave: true,
      formatter: "clang-format --assume-filename=${file}",
    });
  }
  const custom = parseSettings(
    JSON.stringify({
      languages: {
        cpp: { formatter: "clang-format --style=Google --assume-filename=${file}" },
        c: { formatter: "", formatOnSave: false },
        py: { formatOnSave: true, formatter: "ruff format --stdin-filename ${file} -" },
      },
    }),
  );
  expect(fileSettings("main.cpp", custom).formatter).toBe("clang-format --style=Google --assume-filename=${file}");
  expect(fileSettings("main.c", custom)).toEqual({ tabWidth: 4, tabs: false, wrap: false, formatOnSave: false, formatter: "" });
  expect(fileSettings("app.py", custom).formatter).toBe("ruff format --stdin-filename ${file} -");
  expect(() => parseSettings('{"languages": {"cpp": {"formatter": 123}}}')).toThrow('"formatter" must be a string');
});

test("global values, then the language's on top; the built-in languages keep what isn't overridden", () => {
  const s = parseSettings(
    JSON.stringify({
      font: "Iosevka",
      fontSize: 15,
      tabWidth: 2,
      formatOnSave: true,
      languages: { go: { formatOnSave: false }, TS: { tabWidth: 8 } },
    }),
  );
  expect(s.font).toBe("Iosevka");
  expect(s.fontSize).toBe(15);
  expect(fileSettings("a.go", s)).toEqual({ tabWidth: 2, tabs: true, wrap: false, formatOnSave: false });
  expect(fileSettings("a.ts", s)).toEqual({ tabWidth: 8, tabs: false, wrap: false, formatOnSave: true });
  expect(fileSettings("a.md", s).wrap).toBe(true);
  expect(parseSettings("{}")).toEqual(DEFAULTS);
});

test("mistakes are named", () => {
  expect(() => parseSettings("[]")).toThrow("expected an object");
  expect(() => parseSettings('{"tabwidth": 2}')).toThrow('unknown setting "tabwidth"');
  expect(() => parseSettings('{"tabWidth": 0}')).toThrow("1 to 16");
  expect(() => parseSettings('{"wrap": "yes"}')).toThrow('"wrap" must be a boolean');
  expect(() => parseSettings('{"fontSize": 100}')).toThrow("6 to 48");
  expect(() => parseSettings('{"languages": {"go": {"tabs": 1}}}')).toThrow("languages.go");
  expect(() => parseSettings("{")).toThrow();
});

test("a syntax error names the file", () => {
  expect(() => parseSettings("{ broken")).toThrow(/^settings\.json: /);
});

test("inlayHints: off by default, a boolean", () => {
  expect(DEFAULTS.inlayHints).toBe(false);
  expect(parseSettings('{"inlayHints": true}').inlayHints).toBe(true);
  expect(() => parseSettings('{"inlayHints": 1}')).toThrow(/"inlayHints" must be a boolean/);
});

test("ligatures: on by default, a boolean", () => {
  expect(parseSettings("{}").ligatures).toBe(true);
  expect(parseSettings('{"ligatures": false}').ligatures).toBe(false);
  expect(() => parseSettings('{"ligatures": "no"}')).toThrow('settings.json: "ligatures" must be a boolean');
});

test("whichKey is line by default and only takes the three layouts", () => {
  expect(parseSettings("{}").whichKey).toBe("line");
  expect(parseSettings('{"whichKey": "column"}').whichKey).toBe("column");
  expect(() => parseSettings('{"whichKey": "box"}')).toThrow('settings.json: "whichKey" must be one of line, bar, column');
});

test("breadcrumb: on by default, a boolean", () => {
  expect(DEFAULTS.breadcrumb).toBe(true);
  expect(parseSettings('{"breadcrumb": false}').breadcrumb).toBe(false);
  expect(() => parseSettings('{"breadcrumb": "no"}')).toThrow('settings.json: "breadcrumb" must be a boolean');
  expect(parseSettings('{"breadcrumb": true}').breadcrumb).toBe(true);
});

test("terminalFontSize: optional, same range as fontSize", () => {
  expect(DEFAULTS.terminalFontSize).toBeUndefined();
  expect(parseSettings('{"terminalFontSize": 15}').terminalFontSize).toBe(15);
  expect(() => parseSettings('{"terminalFontSize": 99}')).toThrow(/"terminalFontSize" must be a number from 6 to 48/);
});

test("the file tree goes left or right", () => {
  expect(parseSettings('{"sidebar": "right"}').sidebar).toBe("right");
  expect(parseSettings("{}").gitHistory).toBe(true);
  expect(parseSettings('{"gitHistory": false}').gitHistory).toBe(false);
  expect(() => parseSettings('{"gitHistory": "no"}')).toThrow('"gitHistory" must be a boolean');
  expect(parseSettings("{}").inlineBlame).toBe(false);
  expect(parseSettings('{"inlineBlame": true}').inlineBlame).toBe(true);
  expect(() => parseSettings('{"inlineBlame": "no"}')).toThrow('"inlineBlame" must be a boolean');
  expect(() => parseSettings('{"sidebar": "top"}')).toThrow('"sidebar" must be "left" or "right"');
  expect(parseSettings('{"glassOpacity": 0.5}').glassOpacity).toBe(0.5);
  expect(() => parseSettings('{"glassOpacity": 0.1}')).toThrow('"glassOpacity" must be a number from 0.3 to 1');
});

test("an old statusline setting is ignored, status colors are hex per key", () => {
  expect(parseSettings('{"statusline": "bottom"}')).toEqual(DEFAULTS);
  expect(parseSettings('{"statusColors": {"insert": "#98bb6c", "standard": "#7aa2f7"}}').statusColors).toEqual({
    insert: "#98bb6c",
    standard: "#7aa2f7",
  });
  expect(() => parseSettings('{"statusColors": {"pink": "#fff"}}')).toThrow('unknown status color "pink"');
  expect(() => parseSettings('{"statusColors": {"normal": "blue"}}')).toThrow("statusColors.normal must be a hex color");
});

test("tests: adapter ids to command templates", () => {
  expect(parseSettings('{"tests": {"go": "gotestsum ./..."}}').tests).toEqual({ go: "gotestsum ./..." });
  expect(DEFAULTS.tests).toEqual({});
  expect(() => parseSettings('{"tests": ["go"]}')).toThrow('"tests" must be an object of adapter → command');
  expect(() => parseSettings('{"tests": {"cobol": "x"}}')).toThrow("tests.cobol is not a test adapter (go, js, py)");
  expect(() => parseSettings('{"tests": {"go": 1}}')).toThrow("tests.go must be a command (a string)");
});

test("tasks: names to shell commands", () => {
  expect(parseSettings('{"tasks": {"vet": "go vet ./..."}}').tasks).toEqual({ vet: "go vet ./..." });
  expect(() => parseSettings('{"tasks": ["go vet"]}')).toThrow('"tasks" must be an object of name → command');
  expect(() => parseSettings('{"tasks": {"vet": 1}}')).toThrow("tasks.vet must be a command (a string)");
});

test("comments and trailing commas are allowed; strings keep their slashes and commas", () => {
  const s = parseSettings(`// top\n{ /* a */ "font": "a // b, }", // c\n "languages": { "ts": { "tabWidth": 2, }, }, }`);
  expect(s.font).toBe("a // b, }");
  expect(s.languages.ts).toEqual({ tabWidth: 2 });
});

test("markdown reading mode settings", () => {
  expect(DEFAULTS.markdownReadingMode).toBe("smart");
  expect(DEFAULTS.markdownReadingTimeout).toBe(300);
  expect(parseSettings('{"markdownReadingMode": "always"}').markdownReadingMode).toBe("always");
  expect(parseSettings('{"markdownReadingMode": "never"}').markdownReadingMode).toBe("never");
  expect(parseSettings('{"markdownReadingTimeout": 60}').markdownReadingTimeout).toBe(60);
  expect(() => parseSettings('{"markdownReadingMode": "invalid"}')).toThrow(
    /"markdownReadingMode" must be "smart", "always" or "never"/,
  );
  expect(() => parseSettings('{"markdownReadingTimeout": -1}')).toThrow(/"markdownReadingTimeout" must be a non-negative number/);
});

test("markdownHybrid: tables and code by default, [] is all source, mistakes are named", () => {
  expect(DEFAULTS.markdownHybrid).toEqual(["tables", "code"]);
  expect(parseSettings("{}").markdownHybrid).toEqual(["tables", "code"]);
  expect(parseSettings('{"markdownHybrid": []}').markdownHybrid).toEqual([]);
  expect(parseSettings('{"markdownHybrid": ["images", "headings", "images"]}').markdownHybrid).toEqual(["images", "headings"]);
  expect(() => parseSettings('{"markdownHybrid": ["table"]}')).toThrow(/"markdownHybrid" must be a list of headings, text/);
  expect(() => parseSettings('{"markdownHybrid": "tables"}')).toThrow(/"markdownHybrid" must be a list/);
  expect(() => parseSettings('{"markdownHybrid": [1]}')).toThrow(/"markdownHybrid" must be a list/);
});

test("vim mode setting: on by default, boolean", () => {
  expect(DEFAULTS.vim).toBe(true);
  expect(parseSettings('{"vim": false}').vim).toBe(false);
  expect(parseSettings('{"vim": true}').vim).toBe(true);
  expect(() => parseSettings('{"vim": "no"}')).toThrow(/"vim" must be a boolean/);
});

test("keymapPreset: default unless set, only the known presets", () => {
  expect(DEFAULTS.keymapPreset).toBe("default");
  expect(parseSettings('{"keymapPreset": "vscode"}').keymapPreset).toBe("vscode");
  expect(() => parseSettings('{"keymapPreset": "emacs"}')).toThrow(/"keymapPreset" must be one of default, vscode/);
});

test("onboarded: absent until the keys question is answered, a boolean", () => {
  expect(DEFAULTS.onboarded).toBeUndefined();
  expect(parseSettings('{"onboarded": true}').onboarded).toBe(true);
  expect(() => parseSettings('{"onboarded": "yes"}')).toThrow(/"onboarded" must be a boolean/);
});

test("ghost: off by default, a partial object keeps the other default, bad values are refused", () => {
  expect(DEFAULTS.ghost).toEqual({ enabled: false, delayMs: 300, provider: "copilot", endpoint: "", model: "" });
  expect(parseSettings('{"ghost": {"enabled": true}}').ghost).toEqual({
    enabled: true,
    delayMs: 300,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
  expect(parseSettings('{"ghost": {"delayMs": 0}}').ghost).toEqual({
    enabled: false,
    delayMs: 0,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
  expect(() => parseSettings('{"ghost": true}')).toThrow(/"ghost" must be/);
  expect(() => parseSettings('{"ghost": {"enable": true}}')).toThrow(/unknown setting "enable"/);
  expect(() => parseSettings('{"ghost": {"enabled": "yes"}}')).toThrow(/"ghost.enabled" must be a boolean/);
  expect(() => parseSettings('{"ghost": {"delayMs": -1}}')).toThrow(/"ghost.delayMs"/);
  expect(() => parseSettings('{"ghost": {"delayMs": 9999}}')).toThrow(/"ghost.delayMs"/);
  expect(parseSettings('{"ghost": {"provider": "copilot"}}').ghost.provider).toBe("copilot");
  expect(() => parseSettings('{"ghost": {"provider": "nope"}}')).toThrow(
    /"ghost.provider" must be one of "copilot", "openai-compatible"/,
  );
});

test("ghost: the openai-compatible provider brings its endpoint and its model", () => {
  const g = parseSettings(
    '{"ghost": {"provider": "openai-compatible", "endpoint": "http://localhost:11434", "model": "qwen2.5-coder:1.5b"}}',
  ).ghost;
  expect(g.provider).toBe("openai-compatible");
  expect(g.endpoint).toBe("http://localhost:11434");
  expect(g.model).toBe("qwen2.5-coder:1.5b");
  expect(() => parseSettings('{"ghost": {"endpoint": 42}}')).toThrow(/"ghost.endpoint" must be a string/);
  expect(() => parseSettings('{"ghost": {"model": []}}')).toThrow(/"ghost.model" must be a string/);
});

test("the settings.json written for a new user is the defaults", () => {
  expect(parseSettings(template)).toEqual(DEFAULTS);
});

test("servers: custom language servers, validation, and keeping defaults on mistakes", () => {
  try {
    const valid = JSON.stringify({
      servers: {
        zls: { command: "zls", extensions: ["zig"], languageId: "zig" },
        "ruby-lsp": { command: "ruby-lsp", extensions: ["rb"] },
      },
    });
    expect(parseSettings(valid).servers).toEqual({
      zls: { command: "zls", extensions: ["zig"], languageId: "zig" },
      "ruby-lsp": { command: "ruby-lsp", extensions: ["rb"] },
    });

    loadSettings("");
    const badPerServer = [
      JSON.stringify({ servers: { zls: { extensions: ["zig"] } } }),
      JSON.stringify({ servers: { zls: { command: "   ", extensions: ["zig"] } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: [] } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: "zig" } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: [".zig"] } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: ["Zig"] } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: ["zig"], languageId: "" } } }),
      JSON.stringify({ servers: { zls: { command: "zls", extensions: ["zig"], extra: true } } }),
      JSON.stringify({ servers: { zls: "zls" } }),
    ];
    for (const json of badPerServer) {
      expect(() => parseSettings(json), json).toThrow(/servers\.zls/);
      loadSettings(json);
      expect(settingsError(), json).toMatch(/servers\.zls/);
      expect(settings(), json).toEqual(DEFAULTS);
      expect(serverFor("a.zig"), json).toBeUndefined();
    }

    const protoJson = '{"servers":{"__proto__":{"command":"zls","extensions":["zig"]}}}';
    expect(() => parseSettings(protoJson)).toThrow(/servers\.__proto__/);
    loadSettings(protoJson);
    expect(settingsError()).toMatch(/servers\.__proto__/);
    expect(settings()).toEqual(DEFAULTS);

    expect(() => parseSettings('{"servers": ["zls"]}')).toThrow('settings.json: "servers" must be an object');
    loadSettings('{"servers": ["zls"]}');
    expect(settingsError()).toContain('"servers" must be an object');
    expect(settings()).toEqual(DEFAULTS);

    loadSettings(valid);
    expect(settingsError()).toBe("");
    expect(serverFor("a.zig")).toEqual(["zig", "zls"]);
    expect(serverFor("a.rb")).toEqual(["rb", "ruby-lsp"]);
  } finally {
    loadSettings("");
  }
});

test("agent: a command, validated", () => {
  expect(parseSettings("{}").agent.command).toContain("acp");
  expect(parseSettings('{"agent": {"command": " opencode acp "}}').agent.command).toBe("opencode acp");
  expect(() => parseSettings('{"agent": {"command": 5}}')).toThrow('"agent":');
  expect(() => parseSettings('{"agent": "claude"}')).toThrow('"agent":');
});

test("agent.auth: auto by default, login and apikey accepted, anything else refused", () => {
  expect(parseSettings("{}").agent.auth).toBe("auto");
  expect(parseSettings('{"agent": {"command": "x"}}').agent.auth).toBe("auto");
  expect(parseSettings('{"agent": {"command": "x", "auth": "apikey"}}').agent.auth).toBe("apikey");
  expect(parseSettings('{"agent": {"command": "x", "auth": "login"}}').agent.auth).toBe("login");
  expect(() => parseSettings('{"agent": {"command": "x", "auth": "password"}}')).toThrow('"agent.auth"');
});

test("agent.mcpServers: a list, empty by default", () => {
  expect(parseSettings("{}").agent.mcpServers).toEqual([]);
  expect(parseSettings('{"agent": {"command": "x", "mcpServers": [{"name": "a", "command": "b"}, 5]}}').agent.mcpServers).toEqual(
    [{ name: "a", command: "b" }],
  );
  expect(() => parseSettings('{"agent": {"command": "x", "mcpServers": {}}}')).toThrow('"agent.mcpServers"');
});

test("theme packs: available before settings.json names one, and gone when its folder is", () => {
  const frost = {
    id: "frost",
    name: "Frost",
    json: JSON.stringify({ id: "frost", name: "Frost", extends: "nord", ui: { bg0: "#0b0f14" } }),
  };
  try {
    expect(setThemePacks([frost])).toEqual({});
    expect(availableThemes()).toContain("frost");
    loadSettings('{"theme": "frost"}');
    expect(settingsError()).toBe("");
    expect(themeName()).toBe("frost");

    // A settings theme may extend an installed pack: both validation passes see the same specs.
    loadSettings('{"theme": "mine", "themes": {"mine": {"extends": "frost", "ui": {"bg0": "#010203"}}}}');
    expect(settingsError()).toBe("");
    expect(themeName()).toBe("mine");

    // Back to the pack alone, then delete its folder: the default takes over instead of painting nothing.
    loadSettings('{"theme": "frost"}');
    setThemePacks([]);
    expect(availableThemes()).not.toContain("frost");
    expect(settings().theme).toBe(DEFAULTS.theme);

    // A pack that does not parse is skipped and named to Settings, not silently dropped.
    expect(setThemePacks([{ id: "broken", json: "{" }])).toHaveProperty("broken");
    expect(availableThemes()).not.toContain("broken");
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("theme packs: a settings theme that extends a vanished pack keeps the file, and says why it cannot paint", () => {
  try {
    setThemePacks([]); // no pack "frost"
    loadSettings('{"theme": "nord", "fontSize": 20, "themes": {"mine": {"extends": "frost"}}}');
    expect(settingsError()).toBe("");
    expect(settings().fontSize).toBe(20);
    expect(settings().theme).toBe("nord");
    // The row stays visible with the reason; only a theme in use has to fall back.
    expect(themeList().find((e) => e.id === "mine")?.problem).toContain("frost");
  } finally {
    loadSettings("");
  }
});

test("theme packs: a removed pack under a settings theme falls back instead of throwing", () => {
  const frost = { id: "frost", json: JSON.stringify({ id: "frost", extends: "nord", ui: { bg0: "#0b0f14" } }) };
  try {
    setThemePacks([frost]);
    loadSettings('{"theme": "mine", "themes": {"mine": {"extends": "frost"}}}');
    expect(settings().theme).toBe("mine");
    expect(() => setThemePacks([])).not.toThrow();
    expect(settings().theme).toBe(DEFAULTS.theme);
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("theme packs: a pack gone before the start only resets the theme, the rest of settings.json stays", () => {
  try {
    setThemePacks([]); // the folder was deleted outside the app
    loadSettings('{"theme": "frost", "fontSize": 20, "tasks": {"dev": "bun dev"}}');
    expect(settingsError()).toBe("");
    expect(settings().theme).toBe(DEFAULTS.theme);
    expect(settings().fontSize).toBe(20);
    expect(settings().tasks).toEqual({ dev: "bun dev" });

    // Another problem still ignores the file: the recovery is only for the theme.
    loadSettings('{"theme": "frost", "fontSize": "big"}');
    expect(settingsError()).not.toBe("");
    expect(settings().fontSize).toBe(20);
  } finally {
    loadSettings("");
  }
});

test("themeList: built-ins by their names, packs with the name they give themselves, broken packs with the reason", () => {
  try {
    setThemePacks([
      {
        id: "pack",
        name: "My Pack",
        json: JSON.stringify({ id: "pack", name: "My Pack", extends: "nord", ui: { bg0: "#101010" } }),
      },
      { id: "broken", json: "{" },
    ]);
    const list = themeList();
    expect(list.find((t) => t.id === "tokyo-night")).toEqual({ id: "tokyo-night", label: "Tokyo Night", pack: false });
    expect(list.find((t) => t.id === "pack")).toMatchObject({ label: "My Pack", pack: true });
    expect(list.find((t) => t.id === "pack")?.problem).toBeUndefined();
    expect(list.find((t) => t.id === "broken")).toMatchObject({ pack: true });
    expect(list.find((t) => t.id === "broken")?.problem).toBeTruthy();
    expect(themeSpecs().pack).toMatchObject({ ui: { bg0: "#101010" } });
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("themeList: a settings theme wins over a skipped pack with the same id", () => {
  try {
    setThemePacks([{ id: "mine", json: "{" }]);
    loadSettings('{"themes": {"mine": {"extends": "nord"}}}');
    const mine = themeList().find((t) => t.id === "mine");
    expect(mine).toMatchObject({ label: "Mine", pack: false });
    expect(mine?.problem).toBeUndefined();
    expect(mine?.note).toContain("Skipped pack folder");
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("themeList: a pack id from Object.prototype is a pack, not a built-in", () => {
  try {
    setThemePacks([
      { id: "constructor", name: "Ctor", json: JSON.stringify({ id: "constructor", name: "Ctor", extends: "nord" }) },
    ]);
    const ctor = themeList().find((t) => t.id === "constructor");
    expect(ctor).toMatchObject({ label: "Ctor", pack: true });
    expect(ctor?.problem).toBeUndefined();
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("themeList: a pack folder named like a built-in never blocks the built-in", () => {
  try {
    // A folder "nord" is rejected as a pack (built-in name), but the built-in Nord must stay a clean, usable row.
    setThemePacks([{ id: "nord", name: "Impostor", json: JSON.stringify({ id: "nord", extends: "paper" }) }]);
    const nord = themeList().find((t) => t.id === "nord");
    expect(nord).toEqual({
      id: "nord",
      label: "Nord",
      pack: false,
      note: 'Skipped pack folder: "nord" is a built-in theme',
    });
    expect(availableThemes()).toContain("nord");
    expect(themeSpecs().nord).toBeUndefined(); // the impostor never became a spec
  } finally {
    setThemePacks([]);
    loadSettings("");
  }
});

test("themeName: with System on, the desktop's appearance picks the theme", () => {
  const g = globalThis as unknown as { window?: unknown };
  const old = g.window;
  try {
    g.window = { matchMedia: () => ({ matches: false }) };
    loadSettings('{"theme": "nord", "themeFollowsSystem": true, "themeLight": "paper", "themeDark": "nord"}');
    expect(settingsError()).toBe("");
    expect(themeName()).toBe("paper");

    g.window = { matchMedia: () => ({ matches: true }) };
    expect(themeName()).toBe("nord");

    loadSettings('{"theme": "graphite"}');
    expect(themeName()).toBe("graphite");
  } finally {
    g.window = old;
    loadSettings("");
  }
});

test("themeOverride: restoring cancels a preview and returns to the system slot", () => {
  const g = globalThis as unknown as { window?: unknown };
  const old = g.window;
  try {
    g.window = { matchMedia: () => ({ matches: false }) }; // a light desktop
    loadSettings('{"themeFollowsSystem": true, "themeLight": "paper", "themeDark": "nord"}');
    const before = themeOverride();
    expect(before).toBe("");
    expect(setThemeOverride("nord")).toBe(true);
    expect(themeName()).toBe("nord");

    restoreThemeOverride(before);
    expect(themeName()).toBe("paper"); // the light slot again, not a stored override
  } finally {
    g.window = old;
    restoreThemeOverride("");
    loadSettings("");
  }
});

test("settings: a vanished slot theme falls back to its default, wrong types are still rejected", () => {
  // A slot naming a gone pack must not discard the file: it takes the default, the valid theme and the rest stay.
  const s = parseSettings('{"fontSize": 18, "theme": "nord", "themeLight": "nope", "themeDark": "gone"}');
  expect(s.themeLight).toBe(DEFAULTS.themeLight);
  expect(s.themeDark).toBe(DEFAULTS.themeDark);
  expect(s.theme).toBe("nord");
  expect(s.fontSize).toBe(18);
  expect(() => parseSettings('{"themeDark": 5}')).toThrow('"themeDark"');
  expect(parseSettings('{"themeFollowsSystem": true}').themeFollowsSystem).toBe(true);
  expect(() => parseSettings('{"themeFollowsSystem": "yes"}')).toThrow('"themeFollowsSystem"');
});

test("setThemePacks: removing a pack that fills a follow-system slot resets both slots without throwing", () => {
  const g = globalThis as unknown as { window?: unknown };
  const old = g.window;
  try {
    g.window = { matchMedia: () => ({ matches: false }) }; // a light desktop, so themeLight is the active slot
    const pack = {
      id: "pack",
      name: "Pack",
      json: JSON.stringify({ id: "pack", extends: "nord", ui: { bg0: "#101010" } }),
    };
    setThemePacks([pack]);
    loadSettings('{"themeFollowsSystem": true, "themeLight": "pack", "themeDark": "pack"}');
    expect(settingsError()).toBe("");
    expect(themeName()).toBe("pack");

    // The pack goes away: both slots fall back to their defaults, so themeName() stays paintable.
    expect(() => setThemePacks([])).not.toThrow();
    expect(settings().themeLight).toBe(DEFAULTS.themeLight);
    expect(settings().themeDark).toBe(DEFAULTS.themeDark);
    expect(settings().themeFollowsSystem).toBe(true);
    expect(themeName()).toBe(DEFAULTS.themeLight);
    expect(availableThemes()).toContain(themeName());
  } finally {
    g.window = old;
    setThemePacks([]);
    loadSettings("");
  }
});

test("loadSettings: a vanished slot theme on restart keeps the file and defaults the slot", () => {
  try {
    // No pack is installed, so "themeLight": "gone" cannot resolve; the rest of the file must survive.
    loadSettings('{"fontSize": 21, "theme": "nord", "themeFollowsSystem": true, "themeLight": "gone"}');
    expect(settingsError()).toBe("");
    expect(settings().fontSize).toBe(21);
    expect(settings().theme).toBe("nord");
    expect(settings().themeLight).toBe(DEFAULTS.themeLight);
  } finally {
    loadSettings("");
  }
});

test("iconPack: the editor's own glyphs by default, a string in settings.json", () => {
  try {
    expect(DEFAULTS.iconPack).toBe("");
    expect(parseSettings("{}").iconPack).toBe("");
    loadSettings('{"iconPack": "nord"}');
    expect(settings().iconPack).toBe("nord");
    expect(() => parseSettings('{"iconPack": 5}')).toThrow('settings.json: "iconPack" must be a string');
  } finally {
    loadSettings("");
  }
});

test("setIconPacks: the pack the settings name is in use", () => {
  // The glyph is an escape: a private-use character that no editor shows as itself.
  const nord = {
    id: "nord",
    name: "Nord Icons",
    json: JSON.stringify({ id: "nord", name: "Nord Icons", file: { ts: ["\ue628", "#81a1c1"] } }),
  };
  try {
    expect(setIconPacks([nord])).toEqual({});
    loadSettings('{"iconPack": "nord"}');
    expect(settingsError()).toBe("");
    expect(settings().iconPack).toBe("nord");
    expect(activeIconPack()?.id).toBe("nord");
  } finally {
    setIconPacks([]);
    loadSettings("");
  }
});

test("iconPack: a pack that is not installed leaves the editor's own glyphs in use", () => {
  try {
    setIconPacks([]);
    loadSettings('{"iconPack": "gone"}');
    // The pack may have been removed: the file stays valid and only the glyphs fall back.
    expect(settingsError()).toBe("");
    expect(settings().iconPack).toBe("gone");
    expect(activeIconPack()).toBeUndefined();
  } finally {
    loadSettings("");
  }
});

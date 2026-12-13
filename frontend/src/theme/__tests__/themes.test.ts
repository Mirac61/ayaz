import { expect, test } from "vitest";
import { parseSettings } from "../../core/settings";
import {
  applyTheme,
  BUILTIN_THEMES,
  DEFAULT_THEME,
  GLASS_SURFACES_LINUX,
  GLASS_SURFACES_WINDOWS,
  glassSurfaces,
  installedThemes,
  isLight,
  resolveTheme,
  SYNTAX_KEYS,
  TERMINAL_KEYS,
  terminalTheme,
  terminalTransparent,
  themeVars,
  themeNames,
  UI_VARS,
  parseThemeSpecs,
} from "../themes";

test("every built-in theme names every ui and syntax color and the terminal's colors", () => {
  for (const [name, t] of Object.entries(BUILTIN_THEMES)) {
    expect(Object.keys(t.ui).sort(), name).toEqual(Object.keys(UI_VARS).sort());
    expect(Object.keys(t.syntax).sort(), name).toEqual([...SYNTAX_KEYS].sort());
    for (const k of TERMINAL_KEYS.filter((k) => k !== "background")) {
      expect(t.terminal[k], `${name} ${k}`).toBeTruthy();
    }
  }
});

test("built-in themes include arctic and frost palettes without replacing graphite", () => {
  expect(BUILTIN_THEMES.graphite).toBeDefined();
  expect(BUILTIN_THEMES.iceberg).toBeDefined();
  expect(BUILTIN_THEMES.nord).toBeDefined();
  expect(BUILTIN_THEMES.poimandres).toBeDefined();
  expect(BUILTIN_THEMES["ayaz-frost"]).toBeDefined();
  expect(resolveTheme("iceberg").ui.accent).toBe("#84a0c6");
  expect(resolveTheme("nord").ui.accent).toBe("#88c0d0");
  expect(resolveTheme("poimandres").ui.accent).toBe("#5de4c7");
  expect(resolveTheme("ayaz-frost").ui.accent).toBe("#7ec4e0");
});

test("sternklar is built in", () => {
  expect(resolveTheme("sternklar").ui.overlay).toBe("#131722");
});

test("a custom theme changes what it names and keeps the rest of its base", () => {
  const specs = parseThemeSpecs({
    mine: { extends: "kanagawa", ui: { bg0: "#000000" }, syntax: { keyword: "#ff0000" }, terminal: { red: "#00ff00" } },
  });
  const t = resolveTheme("mine", specs);
  expect(t.ui.bg0).toBe("#000000");
  expect(t.ui.bg1).toBe(BUILTIN_THEMES.kanagawa.ui.bg1);
  expect(t.syntax.keyword).toBe("#ff0000");
  expect(t.syntax.fn).toBe(BUILTIN_THEMES.kanagawa.syntax.fn);
  expect(t.terminal.red).toBe("#00ff00");
  expect(t.terminal.green).toBe(BUILTIN_THEMES.kanagawa.terminal.green);
});

test("a theme without extends sits on the default; chains and same-name overrides work", () => {
  const specs = parseThemeSpecs({
    a: { ui: { fg1: "#111111" } },
    b: { extends: "a", ui: { fg2: "#222222" } },
    "tokyo-night": { ui: { bg0: "#010101" } },
  });
  expect(resolveTheme("a", specs).ui.bg0).toBe(BUILTIN_THEMES[DEFAULT_THEME].ui.bg0);
  const b = resolveTheme("b", specs);
  expect(b.ui.fg1).toBe("#111111");
  expect(b.ui.fg2).toBe("#222222");
  const tn = resolveTheme("tokyo-night", specs);
  expect(tn.ui.bg0).toBe("#010101");
  expect(tn.ui.bg1).toBe(BUILTIN_THEMES["tokyo-night"].ui.bg1);
  expect(themeNames(specs)).toEqual(expect.arrayContaining(["graphite", "a", "b", "tokyo-night"]));
});

test("mistakes in themes are named", () => {
  expect(() => resolveTheme("nope")).toThrow('unknown theme "nope", one of frostnacht, graphite');
  expect(() => resolveTheme("a", parseThemeSpecs({ a: { extends: "b" }, b: { extends: "a" } }))).toThrow("in a circle");
  // Prototype keys are not themes: "constructor" and "__proto__" must fail like any other unknown name.
  expect(() => parseThemeSpecs({ a: { constructor: {} } })).toThrow('unknown part "constructor"');
  expect(() => resolveTheme("a", parseThemeSpecs({ a: { extends: "constructor" } }))).toThrow('unknown theme "constructor"');
  expect(() => parseThemeSpecs([])).toThrow('"themes" must be an object');
  expect(() => parseThemeSpecs({ a: { colors: {} } })).toThrow('unknown part "colors"');
  expect(() => parseThemeSpecs({ a: { ui: { bg9: "#000" } } })).toThrow('unknown color "bg9"');
  expect(() => parseThemeSpecs({ a: { ui: { bg0: "red" } } })).toThrow("themes.a.ui.bg0 must be a color");
  expect(() => parseThemeSpecs({ a: { extends: 1 } })).toThrow("extends must be a theme name");
});

test("settings.json: theme and themes are checked together", () => {
  expect(parseSettings("{}").theme).toBe(DEFAULT_THEME);
  const s = parseSettings('{"theme": "mine", "themes": {"mine": {"extends": "gruvbox-dark"}}}');
  expect(s.theme).toBe("mine");
  expect(() => parseSettings('{"theme": "nope"}')).toThrow('unknown theme "nope"');
  expect(() => parseSettings('{"theme": 3}')).toThrow('"theme" must be a theme name');
  // An unused settings theme that extends something missing stays in the file (the page names it); it only fails
  // when someone tries to paint it.
  const broken = parseSettings('{"themes": {"x": {"extends": "missing"}}}');
  expect(Object.keys(broken.themes)).toEqual(["x"]);
  expect(() => resolveTheme("x", broken.themes)).toThrow('unknown theme "missing"');
});

test("applyTheme sets the variables; with glass the surfaces are the theme's own colours, translucent", () => {
  const set = new Map<string, string>();
  const root = {
    setProperty: (k: string, v: string) => void set.set(k, v),
    removeProperty: (k: string) => void set.delete(k),
  } as unknown as CSSStyleDeclaration;
  const t = BUILTIN_THEMES["catppuccin-mocha"];
  applyTheme(t, false, root);
  expect(set.get("--bg-0")).toBe(t.ui.bg0);
  expect(set.get("--status-normal")).toBe(t.ui.statusNormal);
  expect(set.get("--syn-keyword")).toBe(t.syntax.keyword);
  expect(set.get("--syn-line-highlight")).toBe(t.syntax.lineHighlight);
  expect(terminalTheme().background).toBe(t.ui.bg1); // no terminal background: the pane's
  expect(set.get("--term-bg")).toBe(t.ui.bg1);
  expect(terminalTransparent()).toBe(false);
  applyTheme(BUILTIN_THEMES.kanagawa, true, root, "mac");
  expect(set.get("--bg-0")).toBe(
    `color-mix(in srgb, ${BUILTIN_THEMES.kanagawa.ui.bg0} calc(82% * var(--glass, 1)), transparent)`,
  );
  expect(set.get("--fg-1")).toBe(BUILTIN_THEMES.kanagawa.ui.fg1);
  // glass: the terminal cells are see-through, the translucent pane shows
  expect(terminalTheme().background).toBe(`${BUILTIN_THEMES.kanagawa.terminal.background ?? BUILTIN_THEMES.kanagawa.ui.bg1}00`);
  expect(set.get("--term-bg")).toBe("transparent");
  expect(set.get("--overlay-solid")).toBe(BUILTIN_THEMES.kanagawa.ui.overlay);
  expect(set.get("--term-solid")).toBe(BUILTIN_THEMES.kanagawa.terminal.background ?? BUILTIN_THEMES.kanagawa.ui.bg1);
  expect(terminalTransparent()).toBe(true);
  applyTheme(BUILTIN_THEMES.kanagawa, false, root);
  expect(terminalTheme().background).toBe(BUILTIN_THEMES.kanagawa.terminal.background ?? BUILTIN_THEMES.kanagawa.ui.bg1);
  applyTheme(BUILTIN_THEMES.kanagawa, true, root);
  for (const [name, theme] of Object.entries(BUILTIN_THEMES)) {
    applyTheme(theme, true, root);
    expect(terminalTransparent(), name).toBe(true);
  }
  applyTheme(BUILTIN_THEMES.graphite, true, root);
  expect(set.get("--tab")).toBe("transparent"); // an inactive tab stays see-through, not a solid box
});

test("on Windows the glass surfaces keep more of the theme colour", () => {
  const set = new Map<string, string>();
  const root = {
    setProperty: (k: string, v: string) => void set.set(k, v),
    removeProperty: (k: string) => void set.delete(k),
  } as unknown as CSSStyleDeclaration;
  const t = BUILTIN_THEMES.kanagawa;
  applyTheme(t, true, root, "windows");
  expect(set.get("--bg-0")).toBe(`color-mix(in srgb, ${t.ui.bg0} calc(92% * var(--glass, 1)), transparent)`);
  expect(set.get("--bg-sidebar")).toBe(`color-mix(in srgb, ${t.ui.bgSidebar} calc(90% * var(--glass, 1)), transparent)`);
  expect(set.get("--overlay")).toBe(`color-mix(in srgb, ${t.ui.overlay} calc(97% * var(--glass, 1)), transparent)`);
  expect(glassSurfaces("windows")).toBe(GLASS_SURFACES_WINDOWS);
});

test("on Linux the glass keeps almost all of the theme colour: no native blur to hide the desktop", () => {
  const set = new Map<string, string>();
  const root = {
    setProperty: (k: string, v: string) => void set.set(k, v),
    removeProperty: (k: string) => void set.delete(k),
  } as unknown as CSSStyleDeclaration;
  const t = BUILTIN_THEMES.kanagawa;
  applyTheme(t, true, root, "linux");
  expect(set.get("--bg-0")).toBe(`color-mix(in srgb, ${t.ui.bg0} calc(97% * var(--glass, 1)), transparent)`);
  expect(set.get("--bg-sidebar")).toBe(`color-mix(in srgb, ${t.ui.bgSidebar} calc(96% * var(--glass, 1)), transparent)`);
  expect(set.get("--overlay")).toBe(`color-mix(in srgb, ${t.ui.overlay} calc(99% * var(--glass, 1)), transparent)`);
  expect(glassSurfaces("linux")).toBe(GLASS_SURFACES_LINUX);
});

test("installedThemes: a pack extends a built-in theme and carries its own ui, syntax and terminal", () => {
  const json = JSON.stringify({
    id: "frost",
    name: "Frost",
    version: "1.0.0",
    extends: "nord",
    ui: { bg0: "#0b0f14" },
    syntax: { keyword: "#c792ea" },
    terminal: { background: "#0b0f14" },
  });
  const { specs, labels, problems } = installedThemes([{ id: "frost", name: "Frost", json }]);
  expect(problems).toEqual({});
  expect(labels).toEqual({ frost: "Frost" });
  expect(specs.frost).toMatchObject({ extends: "nord", ui: { bg0: "#0b0f14" } });
  const theme = resolveTheme("frost", specs);
  expect(theme.ui.bg0).toBe("#0b0f14");
  expect(theme.ui.bg1).toBe(BUILTIN_THEMES.nord.ui.bg1); // the rest comes from the base
  expect(theme.syntax.keyword).toBe("#c792ea");
});

test("installedThemes: every skip says why, and a name from built-ins or another pack never joins", () => {
  const pack = (id: string, body: object | string, extra: { problem?: string; name?: string } = {}) => ({
    id,
    name: extra.name,
    problem: extra.problem,
    json: typeof body === "string" ? body : JSON.stringify(body),
  });
  const base = { extends: "nord" };
  const { specs, labels, problems } = installedThemes([
    pack("nord", base), // a built-in's name
    pack("broken", "{"), // not JSON
    pack("nofile", "", { problem: "no readable theme.json" }), // Go's problem wins
    pack("nobase", { ui: { bg0: "#000" } }), // no extends
    pack("notbuiltin", { extends: "frost" }), // extends a pack
    pack("badkey", { ...base, ui: { nope: "#000" } }), // unknown colour name
    pack("badcolor", { ...base, ui: { bg0: "blue" } }), // not a colour
    pack("Bad_ID", base), // not an id
    pack("ok", { ...base, ui: { bg0: "#111" } }, { name: "  " }), // a nameless pack keeps its id
  ]);
  expect(Object.keys(specs)).toEqual(["ok"]);
  expect(labels).toEqual({ ok: "ok" });
  expect(Object.keys(problems).sort()).toEqual([
    "Bad_ID",
    "badcolor",
    "badkey",
    "broken",
    "nobase",
    "nofile",
    "nord",
    "notbuiltin",
  ]);
  expect(problems.nord).toContain("built-in");
  expect(problems.nofile).toBe("no readable theme.json");
  expect(problems.nobase).toContain("extends");
  expect(problems.notbuiltin).toContain("built-in");
  expect(problems.badkey).toContain("themes/badkey/theme.json");
  expect(problems.badkey).toContain("unknown color");
  expect(problems.badcolor).toContain("#7e9cd8");
  expect(problems.Bad_ID).toContain("folder name");
});

test("installedThemes: prototype names are not themes", () => {
  const { specs, problems } = installedThemes([
    { id: "constructor", json: JSON.stringify({ extends: "nord" }) },
    { id: "proto", json: JSON.stringify({ extends: "__proto__" }) },
  ]);
  expect(Object.keys(specs)).toEqual(["constructor"]); // an own key, not Object.prototype.constructor
  expect(problems.proto).toContain("extends");
  expect(resolveTheme("constructor", specs).ui.bg0).toBe(BUILTIN_THEMES.nord.ui.bg0);
});

test("a settings theme named __proto__ is a key, not the prototype", () => {
  const s = parseSettings('{"themes": {"__proto__": {"extends": "nord"}}}');
  expect(Object.keys(s.themes)).toEqual(["__proto__"]);
  expect(Object.getPrototypeOf(s.themes)).toBeNull();
  expect(resolveTheme("__proto__", s.themes).ui.bg0).toBe(BUILTIN_THEMES.nord.ui.bg0);
});

test("installedThemes: an unknown top-level key is rejected, not silently dropped", () => {
  const json = JSON.stringify({
    id: "frost",
    name: "Frost",
    author: "Mirac61",
    description: "cold",
    extends: "nord",
    sintax: { keyword: "#c792ea" }, // a typo would lose the colours without a word
  });
  const { specs, problems } = installedThemes([{ id: "frost", json }]);
  expect(specs).toEqual({});
  expect(problems.frost).toContain("themes/frost/theme.json");
  expect(problems.frost).toContain('unknown key "sintax"');
});

test("installedThemes: a pack with the licence and the source of its palette is used", () => {
  // The packs in the catalogue name the licence and the source of the palette; the editor only needs to not
  // reject them.
  const json = JSON.stringify({
    id: "dracula",
    name: "Dracula",
    version: "1.0.0",
    author: "Mirac61",
    description: "The classic purple dark",
    license: "MIT",
    source: "https://github.com/dracula/dracula-theme",
    extends: "graphite",
    ui: { bg0: "#282a36" },
  });
  const { specs, problems } = installedThemes([{ id: "dracula", json }]);
  expect(problems).toEqual({});
  expect(specs.dracula.extends).toBe("graphite");
  expect(specs.dracula.ui).toEqual({ bg0: "#282a36" });
});

test("installedThemes: an empty colour map is a problem, an absent one is fine", () => {
  const { specs, problems } = installedThemes([
    { id: "empty", json: JSON.stringify({ extends: "nord", ui: {} }) },
    { id: "absent", json: JSON.stringify({ extends: "nord", syntax: { keyword: "#c792ea" } }) },
  ]);
  expect(problems.empty).toContain('"ui" must not be empty');
  expect(Object.keys(specs)).toEqual(["absent"]);
});

test("themeVars: a preview panel gets the colours, the terminal is not touched", () => {
  const props = new Map<string, string>();
  const style = { setProperty: (k: string, v: string) => void props.set(k, v) } as unknown as CSSStyleDeclaration;
  const root = { setProperty: (k: string, v: string) => void props.set(k, v) } as unknown as CSSStyleDeclaration;
  applyTheme(BUILTIN_THEMES.nord, false, root);
  const before = terminalTheme().background;

  themeVars(BUILTIN_THEMES.kanagawa, false, style);
  expect(props.get("--bg-0")).toBe(BUILTIN_THEMES.kanagawa.ui.bg0);
  expect(props.get("--syn-keyword")).toBe(BUILTIN_THEMES.kanagawa.syntax.keyword);
  expect(props.get("--term-bg")).toBe(BUILTIN_THEMES.kanagawa.terminal.background);
  expect(terminalTheme().background).toBe(before);
});

test("isLight classifies every colour form the theme validator accepts", () => {
  expect(isLight("#fff")).toBe(true);
  expect(isLight("#ffffff")).toBe(true);
  expect(isLight("#ffffffff")).toBe(true);
  expect(isLight("#000")).toBe(false);
  expect(isLight("#000000")).toBe(false);
  expect(isLight("rgb(255 255 255)")).toBe(true);
  expect(isLight("rgba(0, 0, 0, 0.5)")).toBe(false);
  expect(isLight("hsl(0 0% 100%)")).toBe(true);
  expect(isLight("hsl(0 0% 0%)")).toBe(false);
  // The hue may carry CSS angle units; equivalent angles classify the same.
  expect(isLight("hsl(0.5turn 100% 50%)")).toBe(true);
  expect(isLight("hsl(180deg 100% 50%)")).toBe(true);
  expect(isLight("hsl(3.14159rad 100% 50%)")).toBe(true);
  expect(isLight("hsl(200grad 100% 50%)")).toBe(true);
  expect(isLight("hsl(none 0% 100%)")).toBe(true); // CSS: missing components are zero
  expect(isLight("transparent")).toBe(false);
});

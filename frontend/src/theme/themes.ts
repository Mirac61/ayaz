import type { ITheme } from "@xterm/xterm";

import { BUILTIN_THEMES, DEFAULT_THEME } from "./builtinThemes";
export { BUILTIN_THEMES, DEFAULT_THEME };

// A theme has three parts that one definition keeps together: the chrome (`ui`, CSS variables on :root, see
// tokens.css for the names), the editor's syntax colors (`syntax`, --syn-* variables the CodeMirror theme reads)
// and the terminal's 16 colors. settings.json picks one with "theme" and may define its own under "themes":
//   { "theme": "mine", "themes": { "mine": { "extends": "kanagawa", "ui": { "bg0": "#101014" } } } }

// UI key → CSS variable.
export const UI_VARS = {
  bg0: "--bg-0",
  bgSidebar: "--bg-sidebar",
  bgTabs: "--bg-tabs",
  tab: "--tab",
  tabActive: "--tab-active",
  bg1: "--bg-1",
  bg2: "--bg-2",
  bg3: "--bg-3",
  hover: "--hover",
  overlay: "--overlay",
  edge: "--edge",
  edgeSplit: "--edge-split",
  edgeOverlay: "--edge-overlay",
  fg1: "--fg-1",
  fg2: "--fg-2",
  fg3: "--fg-3",
  fg4: "--fg-4",
  accent: "--accent",
  insert: "--insert",
  visual: "--visual",
  error: "--error",
  warning: "--warning",
  gitAdd: "--git-add",
  gitMod: "--git-mod",
  gitDel: "--git-del",
  statusNormal: "--status-normal",
  statusInsert: "--status-insert",
  statusVisual: "--status-visual",
  statusReplace: "--status-replace",
  statusTerminal: "--status-terminal",
  statusRead: "--status-read",
  statusView: "--status-view",
  statusError: "--status-error",
  statusWarning: "--status-warning",
} as const;
export type UiColors = Record<keyof typeof UI_VARS, string>;

// Surfaces that glass (settings.json "glass") makes translucent, with how much of the theme's own colour stays at
// --glass 1. The strips (tab bar, sidebar header) only tint the panel under them, so both read the same colour on
// the same line; the floating overlay stays nearly solid for legibility.
export const GLASS_SURFACES: Partial<Record<keyof UiColors, number>> = {
  bg0: 0.82,
  bgSidebar: 0.78,
  bgTabs: 0.4,
  tab: 0.6,
  tabActive: 0.9,
  bg1: 0.78,
  bg2: 0.84,
  overlay: 0.95,
};

// macOS draws a real vibrancy backdrop behind the window; Windows 11's Acrylic is subtler, so the same shares read
// as a far more transparent window there. Keep more of the theme's colour; the opacity slider still scales it down.
export const GLASS_SURFACES_WINDOWS: Partial<Record<keyof UiColors, number>> = {
  bg0: 0.92,
  bgSidebar: 0.9,
  bgTabs: 0.55,
  tab: 0.72,
  tabActive: 0.96,
  bg1: 0.9,
  bg2: 0.93,
  overlay: 0.97,
};

// Linux has no vibrancy and no compositor blur the app can rely on, so the desktop would show through sharply.
// Keep almost all of the theme's colour; the opacity slider still scales the little that is left.
export const GLASS_SURFACES_LINUX: Partial<Record<keyof UiColors, number>> = {
  bg0: 0.97,
  bgSidebar: 0.96,
  bgTabs: 0.94,
  tab: 0.9,
  tabActive: 0.99,
  bg1: 0.96,
  bg2: 0.97,
  overlay: 0.99,
};

export type GlassPlatform = "mac" | "linux" | "windows";
const platform = typeof navigator !== "undefined" ? navigator.platform : "";
const currentPlatform: GlassPlatform = /Mac/.test(platform) ? "mac" : /Linux/.test(platform) ? "linux" : "windows";

export const glassSurfaces = (os: GlassPlatform = currentPlatform) =>
  os === "mac" ? GLASS_SURFACES : os === "linux" ? GLASS_SURFACES_LINUX : GLASS_SURFACES_WINDOWS;

// The theme's colour at `share` of its opacity; --glass (settings.json "glassOpacity") scales it live.
const glassed = (color: string, share: number) =>
  color === "transparent" ? color : `color-mix(in srgb, ${color} calc(${share * 100}% * var(--glass, 1)), transparent)`;

export const SYNTAX_KEYS = [
  "fg",
  "comment",
  "keyword",
  "fn",
  "string",
  "number",
  "type",
  "constant",
  "operator",
  "punct",
  "special",
  "field",
  "param",
  "error",
  "cursor",
  "selection",
  "lineHighlight",
] as const;
export type SyntaxColors = Record<(typeof SYNTAX_KEYS)[number], string>;

export const TERMINAL_KEYS = [
  "background",
  "foreground",
  "cursor",
  "selectionBackground",
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;
// "background" may be left out: the terminal then takes the pane's color (ui.bg1).
export type TerminalColors = Partial<Record<(typeof TERMINAL_KEYS)[number], string>>;

export interface Theme {
  ui: UiColors;
  syntax: SyntaxColors;
  terminal: TerminalColors;
}

// What settings.json's "themes" may hold: a theme on top of another one (default graphite).
export interface ThemeSpec {
  extends?: string;
  ui?: Partial<UiColors>;
  syntax?: Partial<SyntaxColors>;
  terminal?: TerminalColors;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
export const synVar = (k: keyof SyntaxColors) => `--syn-${kebab(k)}`;

const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|hsl)a?\([^()]*\)|transparent)$/i;

const isColorObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// Own keys only: BUILTIN_THEMES is a plain object, so "constructor" and "__proto__" would otherwise look like themes.
const owns = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
export const isBuiltinTheme = (id: string) => owns(BUILTIN_THEMES, id);

// One theme spec ("extends" plus ui, syntax, terminal) checked against the names and colours this app knows.
// where names the file and the entry in its error messages, so settings.json and a pack read the same way.
function parseThemeSpec(spec: unknown, where: string): ThemeSpec {
  if (!isColorObject(spec)) {
    throw new Error(`${where} must be an object`);
  }
  const parts: Record<string, readonly string[]> = {
    ui: Object.keys(UI_VARS),
    syntax: SYNTAX_KEYS,
    terminal: TERMINAL_KEYS,
  };
  for (const [part, value] of Object.entries(spec)) {
    if (part === "extends") {
      if (typeof value !== "string") {
        throw new Error(`${where}.extends must be a theme name`);
      }
      continue;
    }
    const keys = owns(parts, part) ? parts[part] : undefined;
    if (!keys) {
      throw new Error(`${where}: unknown part "${part}", one of extends, ui, syntax, terminal`);
    }
    if (!isColorObject(value)) {
      throw new Error(`${where}.${part} must be an object of colors`);
    }
    for (const [k, c] of Object.entries(value)) {
      if (!keys.includes(k)) {
        throw new Error(`${where}.${part}: unknown color "${k}", one of ${keys.join(", ")}`);
      }
      if (typeof c !== "string" || !COLOR.test(c)) {
        throw new Error(`${where}.${part}.${k} must be a color like "#7e9cd8" or "rgb(255 255 255 / 0.1)"`);
      }
    }
  }
  return spec as ThemeSpec;
}

// Checks the "themes" object of settings.json; throws with a message for the status line.
export function parseThemeSpecs(raw: unknown): Record<string, ThemeSpec> {
  if (!isColorObject(raw)) {
    throw new Error('settings.json: "themes" must be an object of name → theme');
  }
  // Null prototype: a theme named "__proto__" must be a key, not the object's prototype.
  const out: Record<string, ThemeSpec> = Object.create(null);
  for (const [name, spec] of Object.entries(raw)) {
    out[name] = parseThemeSpec(spec, `settings.json themes.${name}`);
  }
  return out;
}

export const themeNames = (specs: Record<string, ThemeSpec> = {}) => [
  ...new Set([...Object.keys(BUILTIN_THEMES), ...Object.keys(specs)]),
];

// A theme pack as ConfigService.ThemePacks reads it: the file, plus the problem Go already found (no file, no JSON).
export interface PackThemeFile {
  id: string;
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  problem?: string;
  json?: string;
}

export interface InstalledThemePacks {
  specs: Record<string, ThemeSpec>;
  labels: Record<string, string>; // what Settings shows: the "name" from the file, else the id
  problems: Record<string, string>; // id → why the pack is skipped
}

const PACK_ID = /^[a-z0-9-]{1,32}$/;
// Every top-level key theme.json may carry: the metadata Go reads, plus the spec itself, plus the licence and the
// source of the palette (the packs in the catalogue name them, and the editor only needs to not reject them).
// Anything else is a typo (like "sintax") and would silently lose colours, so it is rejected, not ignored.
const PACK_KEYS = ["id", "name", "version", "author", "description", "license", "source", "extends", "ui", "syntax", "terminal"];

// <config>/themes/<id>/theme.json into the same specs settings.json uses. A pack extends a built-in theme, never
// another pack, and its id never replaces a built-in one: two sources for one name would make "theme" ambiguous.
export function installedThemes(packs: readonly PackThemeFile[]): InstalledThemePacks {
  const specs: Record<string, ThemeSpec> = {};
  const labels: Record<string, string> = {};
  const problems: Record<string, string> = {};
  for (const p of packs) {
    const id = p.id;
    if (p.problem) {
      problems[id] = p.problem;
      continue;
    }
    if (!PACK_ID.test(id)) {
      problems[id] = 'the folder name must be 1-32 lowercase letters, digits or "-"';
      continue;
    }
    if (isBuiltinTheme(id)) {
      problems[id] = `"${id}" is a built-in theme`;
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(p.json || "");
    } catch {
      problems[id] = "theme.json is not valid JSON";
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems[id] = "theme.json must be an object";
      continue;
    }
    const o = raw as Record<string, unknown>;
    const unknown = Object.keys(o).find((k) => !PACK_KEYS.includes(k));
    if (unknown !== undefined) {
      problems[id] = `themes/${id}/theme.json: unknown key "${unknown}", one of ${PACK_KEYS.join(", ")}`;
      continue;
    }
    if (typeof o.extends !== "string" || !isBuiltinTheme(o.extends)) {
      problems[id] = '"extends" must name a built-in theme';
      continue;
    }
    try {
      // Only the parts the file has: an absent "syntax" is fine, an empty object is not a colour map.
      const spec: ThemeSpec = { extends: o.extends };
      for (const part of ["ui", "syntax", "terminal"] as const) {
        const colors = o[part];
        if (colors !== undefined) {
          if (colors && typeof colors === "object" && !Array.isArray(colors) && Object.keys(colors).length === 0) {
            throw new Error(`themes/${id}/theme.json: "${part}" must not be empty; leave it out instead`);
          }
          spec[part] = colors as ThemeSpec[typeof part];
        }
      }
      specs[id] = parseThemeSpec(spec, `themes/${id}/theme.json`);
    } catch (e) {
      problems[id] = e instanceof Error ? e.message : String(e);
      continue;
    }
    labels[id] = typeof o.name === "string" && o.name.trim() ? o.name.trim() : id;
  }
  return { specs, labels, problems };
}

// A theme by name: the ones in settings.json first (a built-in's name there replaces it), then the built-in ones.
// "extends" follows the chain; a theme named like a built-in one, without "extends", changes that built-in theme.
export function resolveTheme(name: string, specs: Record<string, ThemeSpec> = {}, seen: string[] = []): Theme {
  if (seen.includes(name)) {
    throw new Error(`settings.json: themes extend each other in a circle: ${[...seen, name].join(" → ")}`);
  }
  const spec = owns(specs, name) ? specs[name] : undefined;
  if (!spec) {
    const t = isBuiltinTheme(name) ? BUILTIN_THEMES[name] : undefined;
    if (!t) {
      throw new Error(`settings.json: unknown theme "${name}", one of ${themeNames(specs).join(", ")}`);
    }
    return t;
  }
  const base = spec.extends ?? (isBuiltinTheme(name) ? name : DEFAULT_THEME);
  const parent =
    base === name && isBuiltinTheme(base) ? resolveTheme(base, {}, seen) : resolveTheme(base, specs, [...seen, name]);
  return {
    ui: { ...parent.ui, ...spec.ui },
    syntax: { ...parent.syntax, ...spec.syntax },
    terminal: { ...parent.terminal, ...spec.terminal },
  };
}

let terminal: ITheme = BUILTIN_THEMES[DEFAULT_THEME].terminal;

// The xterm theme of the applied theme.
export const terminalTheme = (): ITheme => terminal;
// Glass makes the terminal's cells see-through; only then xterm needs its slower transparent-capable drawing.
export const terminalTransparent = (): boolean => /^#[0-9a-f]{6}00$/i.test(terminal.background ?? "");

// The color with alpha 0. xterm takes the text color of reverse video from the background's RGB, so that stays.
const seeThrough = (color: string) => {
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1];
  if (!hex) {
    return "#00000000";
  }
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
  return `#${full.slice(0, 6)}00`;
};

// Whether a #rrggbb page color is light (perceived brightness over half); any other notation counts as dark.
// The luma of a CSS colour the themes accept: hex (3/4/6/8 digits), rgb()/rgba() and hsl()/hsla(). Alpha is ignored;
// "transparent" and anything unparsable count as dark, like the previous hex-only check.
const colorChannels = (color: string): [number, number, number] | null => {
  const c = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(c);
  if (hex) {
    const h = hex[1].length <= 4 ? [...hex[1]].map((x) => x + x).join("") : hex[1];
    if (h.length !== 6 && h.length !== 8) {
      return null;
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    const num = (s: string) => (s === "none" ? 0 : s.endsWith("%") ? (parseFloat(s) * 255) / 100 : parseFloat(s));
    const [r, g, b] = parts.slice(0, 3).map(num);
    if ([r, g, b].every(Number.isFinite)) {
      return [Math.max(0, Math.min(255, r)), Math.max(0, Math.min(255, g)), Math.max(0, Math.min(255, b))];
    }
    return null;
  }
  const hsl = /^hsla?\(([^)]+)\)$/i.exec(c);
  if (hsl) {
    const parts = hsl[1].split(/[\s,/]+/).filter(Boolean);
    const num = (raw: string) => (raw === "none" ? 0 : Number.parseFloat(raw)); // CSS: a missing component is zero
    const hue = (raw: string) => {
      const n = num(raw);
      if (raw.endsWith("turn")) {
        return n * 360;
      }
      if (raw.endsWith("grad")) {
        return n * 0.9;
      }
      if (raw.endsWith("rad")) {
        return (n * 180) / Math.PI;
      }
      return n; // deg, or a unitless number of degrees
    };
    const h = ((hue(parts[0]) % 360) + 360) % 360;
    const s = num(parts[1]) / 100;
    const l = num(parts[2]) / 100;
    if ([h, s, l].every(Number.isFinite)) {
      const k = (n: number) => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
    }
    return null;
  }
  return null;
};

export const isLight = (color: string) => {
  const rgb = colorChannels(color);
  return !!rgb && (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 > 0.5;
};

// Puts a theme on the page: chrome and syntax colors as variables on :root, the terminal's colors for new and open
// terminals (they ask terminalTheme again). With glass on, the surfaces are the theme's own colours, translucent.
// The theme as CSS variables in any style object: the document's (see applyTheme) or a preview panel's.
export function themeVars(theme: Theme, glass: boolean, root: CSSStyleDeclaration, os: GlassPlatform = currentPlatform) {
  const surfaces = glass ? glassSurfaces(os) : undefined;
  for (const [k, v] of Object.entries(UI_VARS) as [keyof UiColors, string][]) {
    const share = surfaces?.[k];
    root.setProperty(v, share === undefined ? theme.ui[k] : glassed(theme.ui[k], share));
  }
  root.setProperty("--night", theme.ui.bg0); // opaque even with glass: the start page's ground
  // opaque even with glass, for editor tooltips: at a low glassOpacity the code underneath makes them unreadable
  root.setProperty("--overlay-solid", theme.ui.overlay);
  for (const k of SYNTAX_KEYS) {
    root.setProperty(synVar(k), theme.syntax[k]);
  }
  // With glass the cells and the pane around them are see-through: the pane under the terminal already carries the translucent colour, a second layer would darken it.
  const background = theme.terminal.background ?? theme.ui.bg1;
  root.setProperty("color-scheme", isLight(theme.ui.bg1) ? "light" : "dark"); // scrollbars and native controls
  // the pane around xterm's cells, so no strip of another color shows
  root.setProperty("--term-bg", glass ? "transparent" : background);
  // opaque even with glass, for the floating shell: nothing of the code may show through its text
  root.setProperty("--term-solid", background);
}

export function applyTheme(
  theme: Theme,
  glass = false,
  root = document.documentElement.style,
  os: GlassPlatform = currentPlatform,
) {
  themeVars(theme, glass, root, os);
  const background = theme.terminal.background ?? theme.ui.bg1;
  // Only the real paint changes the terminal: a preview panel sets the same variables without touching xterm.
  terminal = { ...theme.terminal, background: glass ? seeThrough(background) : background };
}

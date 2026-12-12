import type { ITheme } from "@xterm/xterm";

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

const KANAGAWA_SYNTAX: SyntaxColors = {
  fg: "#dcd7ba",
  comment: "#8a8980",
  keyword: "#957fb8",
  fn: "#7e9cd8",
  string: "#98bb6c",
  number: "#d27e99",
  type: "#7aa89f",
  constant: "#ffa066",
  operator: "#c0a36e",
  punct: "#9cabca",
  special: "#e6c384",
  field: "#e6c384",
  param: "#b8b4d0",
  error: "#e82424",
  cursor: "#dcd7ba",
  selection: "rgb(255 255 255 / 0.1)",
  lineHighlight: "rgb(255 255 255 / 0.05)",
};

// Kanagawa (wave) terminal colors, from kanagawa.nvim's terminal palette.
const KANAGAWA_TERMINAL: TerminalColors = {
  foreground: "#dcd7ba",
  cursor: "#dcd7ba",
  selectionBackground: "#ffffff1a",
  black: "#090618",
  red: "#c34043",
  green: "#76946a",
  yellow: "#c0a36e",
  blue: "#7e9cd8",
  magenta: "#957fb8",
  cyan: "#6a9589",
  white: "#c8c093",
  brightBlack: "#727169",
  brightRed: "#e82424",
  brightGreen: "#98bb6c",
  brightYellow: "#e6c384",
  brightBlue: "#7fb4ca",
  brightMagenta: "#938aa9",
  brightCyan: "#7aa89f",
  brightWhite: "#dcd7ba",
};

// "Frostnacht": a cool night where chrome and code share one surface. Ice marks where you are. The default.
const frostnacht: Theme = {
  ui: {
    bg0: "#0c0f14",
    bgSidebar: "#0f131a",
    bgTabs: "#0c0f14",
    tab: "transparent",
    tabActive: "#1a212c",
    bg1: "#0c0f14",
    bg2: "#141922",
    bg3: "#2a3342",
    hover: "#171e28",
    overlay: "#141922",
    edge: "rgb(180 210 255 / 0.08)",
    edgeSplit: "rgb(180 210 255 / 0.08)",
    edgeOverlay: "rgb(143 208 255 / 0.14)",
    fg1: "#eef2f7",
    fg2: "#b3bccb",
    fg3: "#939db0",
    fg4: "#7d879a",
    accent: "#8fd0ff",
    insert: "#8fd9a8",
    visual: "#b39cf0",
    error: "#f07178",
    warning: "#f0a35e",
    gitAdd: "#7fbf8e",
    gitMod: "#7ea6e0",
    gitDel: "#f07178",
    // normal mode is the resting state, so it stays quiet; the others are signals
    statusNormal: "#7d879a",
    statusInsert: "#8fd9a8",
    statusVisual: "#b39cf0",
    statusReplace: "#f07178",
    statusTerminal: "#e3c37f",
    statusRead: "#7ccfc4",
    statusView: "#8fb4f5",
    statusError: "#f07178",
    statusWarning: "#f0a35e",
  },
  syntax: {
    fg: "#d9e1ec",
    comment: "#737f94",
    keyword: "#b3a6ef",
    fn: "#8fb4f5",
    string: "#9fd4a8",
    number: "#e8a3b8",
    type: "#7ccfc4",
    constant: "#e8a3b8",
    operator: "#93a3bb",
    punct: "#7f8aa0",
    special: "#c7b8f5",
    field: "#c9d3e3",
    param: "#c5c0e8",
    error: "#f07178",
    cursor: "#8fd0ff",
    selection: "rgb(143 208 255 / 0.17)",
    lineHighlight: "rgb(180 210 255 / 0.04)",
  },
  terminal: {
    foreground: "#d9e1ec",
    cursor: "#8fd0ff",
    selectionBackground: "#8fd0ff2e",
    black: "#1a212c",
    red: "#f07178",
    green: "#8fd9a8",
    yellow: "#e3c37f",
    blue: "#7ea6e0",
    magenta: "#b39cf0",
    cyan: "#7ccfc4",
    white: "#b3bccb",
    brightBlack: "#737f94",
    brightRed: "#ff8b92",
    brightGreen: "#a9e8bf",
    brightYellow: "#f0d69b",
    brightBlue: "#8fd0ff",
    brightMagenta: "#cbb8ff",
    brightCyan: "#98e2d8",
    brightWhite: "#eef2f7",
  },
};

// Neutral graphite chrome with Kanagawa colors in the code and the terminal.
const graphite: Theme = {
  ui: {
    bg0: "#161617",
    bgSidebar: "#161617",
    bgTabs: "#161617",
    tab: "transparent",
    tabActive: "#2a2a2d",
    bg1: "#161617",
    bg2: "#1b1b1d",
    bg3: "#3a3a3d",
    hover: "#2c2c2e",
    overlay: "#242426",
    edge: "rgb(255 255 255 / 0.09)",
    edgeSplit: "rgb(255 255 255 / 0.09)",
    edgeOverlay: "rgb(255 255 255 / 0.13)",
    fg1: "#f2f2f3",
    fg2: "#bcbcc1",
    fg3: "#a0a0a6",
    fg4: "#92929a",
    accent: "#7e9cd8",
    insert: "#98bb6c",
    visual: "#957fb8",
    error: "#e82424",
    warning: "#ff9e3b",
    gitAdd: "#76946a",
    gitMod: "#7e9cd8",
    gitDel: "#c34043",
    statusNormal: "#7e9cd8",
    statusInsert: "#98bb6c",
    statusVisual: "#957fb8",
    statusReplace: "#e46876",
    statusTerminal: "#c0a36e",
    statusRead: "#7aa89f",
    statusView: "#9cabca",
    statusError: "#e46876",
    statusWarning: "#dca561",
  },
  syntax: KANAGAWA_SYNTAX,
  terminal: KANAGAWA_TERMINAL,
};

const kanagawa: Theme = {
  ui: {
    ...graphite.ui,
    bg0: "#111217",
    bgSidebar: "#14151b",
    bgTabs: "#13141a",
    tabActive: "#252734",
    bg1: "#171820",
    bg2: "#1b1c25",
    bg3: "#2a2c3a",
    hover: "#1f212c",
    overlay: "#181922",
    edge: "rgb(220 215 186 / 0.1)",
    edgeSplit: "rgb(220 215 186 / 0.1)",
    edgeOverlay: "rgb(220 215 186 / 0.14)",
    fg1: "#dcd7ba",
    fg2: "#c2beaa",
    fg3: "#9a9a9e",
    fg4: "#8c8c98",
  },
  syntax: KANAGAWA_SYNTAX,
  terminal: { ...KANAGAWA_TERMINAL, background: "#16171d" },
};

const tokyoNight: Theme = {
  ui: {
    bg0: "#16161e",
    bgSidebar: "#16161e",
    bgTabs: "#16161e",
    tab: "transparent",
    tabActive: "#292e42",
    bg1: "#1a1b26",
    bg2: "#1f2133",
    bg3: "#3b4261",
    hover: "#24283b",
    overlay: "#1f2335",
    edge: "rgb(192 202 245 / 0.1)",
    edgeSplit: "rgb(192 202 245 / 0.1)",
    edgeOverlay: "rgb(192 202 245 / 0.14)",
    fg1: "#c0caf5",
    fg2: "#a9b1d6",
    fg3: "#9aa5ce",
    fg4: "#8b95c6",
    accent: "#7aa2f7",
    insert: "#9ece6a",
    visual: "#bb9af7",
    error: "#f7768e",
    warning: "#e0af68",
    gitAdd: "#9ece6a",
    gitMod: "#7aa2f7",
    gitDel: "#f7768e",
    statusNormal: "#7aa2f7",
    statusInsert: "#9ece6a",
    statusVisual: "#bb9af7",
    statusReplace: "#f7768e",
    statusTerminal: "#e0af68",
    statusRead: "#73daca",
    statusView: "#9aa5ce",
    statusError: "#f7768e",
    statusWarning: "#e0af68",
  },
  syntax: {
    fg: "#c0caf5",
    comment: "#636da6",
    keyword: "#bb9af7",
    fn: "#7aa2f7",
    string: "#9ece6a",
    number: "#ff9e64",
    type: "#2ac3de",
    constant: "#ff9e64",
    operator: "#89ddff",
    punct: "#9aa5ce",
    special: "#e0af68",
    field: "#73daca",
    param: "#e0af68",
    error: "#f7768e",
    cursor: "#c0caf5",
    selection: "rgb(122 162 247 / 0.2)",
    lineHighlight: "rgb(192 202 245 / 0.05)",
  },
  terminal: {
    foreground: "#c0caf5",
    cursor: "#c0caf5",
    selectionBackground: "#7aa2f733",
    black: "#15161e",
    red: "#f7768e",
    green: "#9ece6a",
    yellow: "#e0af68",
    blue: "#7aa2f7",
    magenta: "#bb9af7",
    cyan: "#7dcfff",
    white: "#a9b1d6",
    brightBlack: "#414868",
    brightRed: "#f7768e",
    brightGreen: "#9ece6a",
    brightYellow: "#e0af68",
    brightBlue: "#7aa2f7",
    brightMagenta: "#bb9af7",
    brightCyan: "#7dcfff",
    brightWhite: "#c0caf5",
  },
};

const catppuccinMocha: Theme = {
  ui: {
    bg0: "#11111b",
    bgSidebar: "#181825",
    bgTabs: "#181825",
    tab: "transparent",
    tabActive: "#313244",
    bg1: "#1e1e2e",
    bg2: "#222235",
    bg3: "#45475a",
    hover: "#2a2b3c",
    overlay: "#181825",
    edge: "rgb(205 214 244 / 0.1)",
    edgeSplit: "rgb(205 214 244 / 0.1)",
    edgeOverlay: "rgb(205 214 244 / 0.14)",
    fg1: "#cdd6f4",
    fg2: "#bac2de",
    fg3: "#a6adc8",
    fg4: "#9aa0ba",
    accent: "#89b4fa",
    insert: "#a6e3a1",
    visual: "#cba6f7",
    error: "#f38ba8",
    warning: "#fab387",
    gitAdd: "#a6e3a1",
    gitMod: "#89b4fa",
    gitDel: "#f38ba8",
    statusNormal: "#89b4fa",
    statusInsert: "#a6e3a1",
    statusVisual: "#cba6f7",
    statusReplace: "#f38ba8",
    statusTerminal: "#f9e2af",
    statusRead: "#94e2d5",
    statusView: "#b4befe",
    statusError: "#f38ba8",
    statusWarning: "#fab387",
  },
  syntax: {
    fg: "#cdd6f4",
    comment: "#7f849c",
    keyword: "#cba6f7",
    fn: "#89b4fa",
    string: "#a6e3a1",
    number: "#fab387",
    type: "#f9e2af",
    constant: "#fab387",
    operator: "#89dceb",
    punct: "#9399b2",
    special: "#f5c2e7",
    field: "#b4befe",
    param: "#eba0ac",
    error: "#f38ba8",
    cursor: "#f5e0dc",
    selection: "rgb(147 153 178 / 0.25)",
    lineHighlight: "rgb(205 214 244 / 0.05)",
  },
  terminal: {
    foreground: "#cdd6f4",
    cursor: "#f5e0dc",
    selectionBackground: "#9399b240",
    black: "#45475a",
    red: "#f38ba8",
    green: "#a6e3a1",
    yellow: "#f9e2af",
    blue: "#89b4fa",
    magenta: "#f5c2e7",
    cyan: "#94e2d5",
    white: "#bac2de",
    brightBlack: "#585b70",
    brightRed: "#f38ba8",
    brightGreen: "#a6e3a1",
    brightYellow: "#f9e2af",
    brightBlue: "#89b4fa",
    brightMagenta: "#f5c2e7",
    brightCyan: "#94e2d5",
    brightWhite: "#a6adc8",
  },
};

const gruvboxDark: Theme = {
  ui: {
    bg0: "#1d2021",
    bgSidebar: "#1d2021",
    bgTabs: "#1d2021",
    tab: "transparent",
    tabActive: "#3c3836",
    bg1: "#282828",
    bg2: "#2e2c2a",
    bg3: "#504945",
    hover: "#32302f",
    overlay: "#32302f",
    edge: "rgb(235 219 178 / 0.1)",
    edgeSplit: "rgb(235 219 178 / 0.1)",
    edgeOverlay: "rgb(235 219 178 / 0.14)",
    fg1: "#ebdbb2",
    fg2: "#d5c4a1",
    fg3: "#bdae93",
    fg4: "#b0a086",
    accent: "#83a598",
    insert: "#b8bb26",
    visual: "#d3869b",
    error: "#fb4934",
    warning: "#fe8019",
    gitAdd: "#b8bb26",
    gitMod: "#83a598",
    gitDel: "#fb4934",
    statusNormal: "#83a598",
    statusInsert: "#b8bb26",
    statusVisual: "#d3869b",
    statusReplace: "#fb4934",
    statusTerminal: "#fabd2f",
    statusRead: "#8ec07c",
    statusView: "#a89984",
    statusError: "#fb4934",
    statusWarning: "#fe8019",
  },
  syntax: {
    fg: "#ebdbb2",
    comment: "#928374",
    keyword: "#fb4934",
    fn: "#b8bb26",
    string: "#8ec07c",
    number: "#d3869b",
    type: "#fabd2f",
    constant: "#d3869b",
    operator: "#fe8019",
    punct: "#a89984",
    special: "#fe8019",
    field: "#83a598",
    param: "#d5c4a1",
    error: "#fb4934",
    cursor: "#ebdbb2",
    selection: "rgb(235 219 178 / 0.18)",
    lineHighlight: "rgb(235 219 178 / 0.05)",
  },
  terminal: {
    foreground: "#ebdbb2",
    cursor: "#ebdbb2",
    selectionBackground: "#ebdbb22e",
    black: "#282828",
    red: "#cc241d",
    green: "#98971a",
    yellow: "#d79921",
    blue: "#458588",
    magenta: "#b16286",
    cyan: "#689d6a",
    white: "#a89984",
    brightBlack: "#928374",
    brightRed: "#fb4934",
    brightGreen: "#b8bb26",
    brightYellow: "#fabd2f",
    brightBlue: "#83a598",
    brightMagenta: "#d3869b",
    brightCyan: "#8ec07c",
    brightWhite: "#ebdbb2",
  },
};

export const DEFAULT_THEME = "frostnacht";
// A light theme: white paper with Kanagawa Lotus hues, darkened so code keeps 4.5:1 on the page.
const paper: Theme = {
  ui: {
    bg0: "#eeeef0",
    bgSidebar: "#f3f3f5",
    bgTabs: "#eaeaec",
    tab: "transparent",
    tabActive: "#ffffff",
    bg1: "#fafafb",
    bg2: "#ffffff",
    bg3: "#cfcfd6",
    hover: "#e3e3e8",
    overlay: "#ffffff",
    edge: "rgb(0 0 0 / 0.1)",
    edgeSplit: "rgb(0 0 0 / 0.1)",
    edgeOverlay: "rgb(0 0 0 / 0.16)",
    fg1: "#1d1d21",
    fg2: "#41414a",
    fg3: "#585862",
    fg4: "#6a6a75",
    accent: "#2b5fb8",
    insert: "#3a7a28",
    visual: "#7a3fa8",
    error: "#c62828",
    warning: "#b85600",
    gitAdd: "#3a7a28",
    gitMod: "#2b5fb8",
    gitDel: "#c62828",
    statusNormal: "#2b5fb8",
    statusInsert: "#3a7a28",
    statusVisual: "#7a3fa8",
    statusReplace: "#c0344f",
    statusTerminal: "#8a6a00",
    statusRead: "#1f7a72",
    statusView: "#55586a",
    statusError: "#c62828",
    statusWarning: "#b85600",
  },
  syntax: {
    fg: "#2b2b33",
    comment: "#6f6f7a",
    keyword: "#7a3fa8",
    fn: "#2b5fb8",
    string: "#3a7a28",
    number: "#b03a63",
    type: "#1f7a72",
    constant: "#b85600",
    operator: "#8a6a00",
    punct: "#55586a",
    special: "#8a6a14",
    field: "#7d6317",
    param: "#5a4c8a",
    error: "#c62828",
    cursor: "#1d1d21",
    selection: "rgb(43 95 184 / 0.18)",
    lineHighlight: "rgb(0 0 0 / 0.045)",
  },
  terminal: {
    foreground: "#2b2b33",
    cursor: "#2b2b33",
    selectionBackground: "#2b5fb82e",
    black: "#2b2b33",
    red: "#c62828",
    green: "#3a7a28",
    yellow: "#8a6a00",
    blue: "#2b5fb8",
    magenta: "#7a3fa8",
    cyan: "#1f7a72",
    white: "#a0a0aa",
    brightBlack: "#6f6f7a",
    brightRed: "#e03a3a",
    brightGreen: "#4f9a38",
    brightYellow: "#a78500",
    brightBlue: "#4a7fd8",
    brightMagenta: "#9a5cc8",
    brightCyan: "#2f9a90",
    brightWhite: "#75757f",
  },
};

const iceberg: Theme = {
  ui: {
    bg0: "#12141c",
    bgSidebar: "#12141c",
    bgTabs: "#12141c",
    tab: "transparent",
    tabActive: "#1e2132",
    bg1: "#161821",
    bg2: "#181a24",
    bg3: "#272c42",
    hover: "#1e2132",
    overlay: "#1e2132",
    edge: "rgb(198 200 209 / 0.1)",
    edgeSplit: "rgb(198 200 209 / 0.1)",
    edgeOverlay: "rgb(198 200 209 / 0.15)",
    fg1: "#c6c8d1",
    fg2: "#9da1b2",
    fg3: "#818596",
    fg4: "#6b7089",
    accent: "#84a0c6",
    insert: "#b4be82",
    visual: "#a093c7",
    error: "#e27878",
    warning: "#e2a478",
    gitAdd: "#b4be82",
    gitMod: "#84a0c6",
    gitDel: "#e27878",
    statusNormal: "#89b8c2",
    statusInsert: "#b4be82",
    statusVisual: "#a093c7",
    statusReplace: "#e27878",
    statusTerminal: "#e2a478",
    statusRead: "#89b8c2",
    statusView: "#84a0c6",
    statusError: "#e27878",
    statusWarning: "#e2a478",
  },
  syntax: {
    fg: "#c6c8d1",
    comment: "#6b7089",
    keyword: "#84a0c6",
    fn: "#89b8c2",
    string: "#89b8c2",
    number: "#a093c7",
    type: "#91acd1",
    constant: "#a093c7",
    operator: "#84a0c6",
    punct: "#c6c8d1",
    special: "#e2a478",
    field: "#89b8c2",
    param: "#c6c8d1",
    error: "#e27878",
    cursor: "#d2d4de",
    selection: "rgb(132 160 198 / 0.2)",
    lineHighlight: "rgb(255 255 255 / 0.04)",
  },
  terminal: {
    foreground: "#c6c8d1",
    cursor: "#d2d4de",
    selectionBackground: "#84a0c633",
    black: "#1e2132",
    red: "#e27878",
    green: "#b4be82",
    yellow: "#e2a478",
    blue: "#84a0c6",
    magenta: "#a093c7",
    cyan: "#89b8c2",
    white: "#c6c8d1",
    brightBlack: "#6b7089",
    brightRed: "#e98989",
    brightGreen: "#c0ca8e",
    brightYellow: "#e9b189",
    brightBlue: "#91acd1",
    brightMagenta: "#ada0d3",
    brightCyan: "#95c4ce",
    brightWhite: "#d2d4de",
  },
};

const nord: Theme = {
  ui: {
    bg0: "#242933",
    bgSidebar: "#242933",
    bgTabs: "#242933",
    tab: "transparent",
    tabActive: "#3b4252",
    bg1: "#2e3440",
    bg2: "#333a47",
    bg3: "#434c5e",
    hover: "#3b4252",
    overlay: "#2e3440",
    edge: "rgb(216 222 233 / 0.1)",
    edgeSplit: "rgb(216 222 233 / 0.1)",
    edgeOverlay: "rgb(216 222 233 / 0.15)",
    fg1: "#eceff4",
    fg2: "#e5e9f0",
    fg3: "#d8dee9",
    fg4: "#9aa5b8",
    accent: "#88c0d0",
    insert: "#a3be8c",
    visual: "#b48ead",
    error: "#bf616a",
    warning: "#ebcb8b",
    gitAdd: "#a3be8c",
    gitMod: "#88c0d0",
    gitDel: "#bf616a",
    statusNormal: "#88c0d0",
    statusInsert: "#a3be8c",
    statusVisual: "#b48ead",
    statusReplace: "#bf616a",
    statusTerminal: "#ebcb8b",
    statusRead: "#8fbcbb",
    statusView: "#81a1c1",
    statusError: "#bf616a",
    statusWarning: "#ebcb8b",
  },
  syntax: {
    fg: "#d8dee9",
    comment: "#616e88",
    keyword: "#81a1c1",
    fn: "#88c0d0",
    string: "#a3be8c",
    number: "#b48ead",
    type: "#8fbcbb",
    constant: "#b48ead",
    operator: "#81a1c1",
    punct: "#eceff4",
    special: "#ebcb8b",
    field: "#d8dee9",
    param: "#d8dee9",
    error: "#bf616a",
    cursor: "#d8dee9",
    selection: "rgb(136 192 208 / 0.2)",
    lineHighlight: "rgb(236 239 244 / 0.05)",
  },
  terminal: {
    foreground: "#d8dee9",
    cursor: "#d8dee9",
    selectionBackground: "#88c0d033",
    black: "#3b4252",
    red: "#bf616a",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    magenta: "#b48ead",
    cyan: "#88c0d0",
    white: "#e5e9f0",
    brightBlack: "#4c566a",
    brightRed: "#bf616a",
    brightGreen: "#a3be8c",
    brightYellow: "#ebcb8b",
    brightBlue: "#81a1c1",
    brightMagenta: "#b48ead",
    brightCyan: "#8fbcbb",
    brightWhite: "#eceff4",
  },
};

const poimandres: Theme = {
  ui: {
    bg0: "#171922",
    bgSidebar: "#171922",
    bgTabs: "#171922",
    tab: "transparent",
    tabActive: "#252b3d",
    bg1: "#1b1e28",
    bg2: "#202330",
    bg3: "#30374f",
    hover: "#252b3d",
    overlay: "#1b1e28",
    edge: "rgb(166 172 205 / 0.1)",
    edgeSplit: "rgb(166 172 205 / 0.1)",
    edgeOverlay: "rgb(166 172 205 / 0.15)",
    fg1: "#e4f0fb",
    fg2: "#a6accd",
    fg3: "#767c9d",
    fg4: "#5e6687",
    accent: "#5de4c7",
    insert: "#5de4c7",
    visual: "#d0679d",
    error: "#d0679d",
    warning: "#fffac2",
    gitAdd: "#5de4c7",
    gitMod: "#89ddff",
    gitDel: "#d0679d",
    statusNormal: "#5de4c7",
    statusInsert: "#5de4c7",
    statusVisual: "#d0679d",
    statusReplace: "#d0679d",
    statusTerminal: "#fffac2",
    statusRead: "#89ddff",
    statusView: "#add7ff",
    statusError: "#d0679d",
    statusWarning: "#fffac2",
  },
  syntax: {
    fg: "#a6accd",
    comment: "#5e6687",
    keyword: "#d0679d",
    fn: "#89ddff",
    string: "#5de4c7",
    number: "#add7ff",
    type: "#add7ff",
    constant: "#fffac2",
    operator: "#89ddff",
    punct: "#a6accd",
    special: "#fffac2",
    field: "#89ddff",
    param: "#e4f0fb",
    error: "#d0679d",
    cursor: "#ffffff",
    selection: "rgb(93 228 199 / 0.2)",
    lineHighlight: "rgb(228 240 251 / 0.05)",
  },
  terminal: {
    foreground: "#a6accd",
    cursor: "#ffffff",
    selectionBackground: "#5de4c733",
    black: "#171922",
    red: "#d0679d",
    green: "#5de4c7",
    yellow: "#fffac2",
    blue: "#89ddff",
    magenta: "#fcc5e9",
    cyan: "#add7ff",
    white: "#e4f0fb",
    brightBlack: "#5e6687",
    brightRed: "#d0679d",
    brightGreen: "#5de4c7",
    brightYellow: "#fffac2",
    brightBlue: "#89ddff",
    brightMagenta: "#fcc5e9",
    brightCyan: "#add7ff",
    brightWhite: "#ffffff",
  },
};

const ayazFrost: Theme = {
  ui: {
    bg0: "#11141c",
    bgSidebar: "#11141c",
    bgTabs: "#11141c",
    tab: "transparent",
    tabActive: "#1d2333",
    bg1: "#151924",
    bg2: "#181d2a",
    bg3: "#283045",
    hover: "#1d2333",
    overlay: "#151924",
    edge: "rgb(126 196 224 / 0.12)",
    edgeSplit: "rgb(126 196 224 / 0.12)",
    edgeOverlay: "rgb(126 196 224 / 0.18)",
    fg1: "#eef4fc",
    fg2: "#9cb0cc",
    fg3: "#778ca8",
    fg4: "#586985",
    accent: "#7ec4e0",
    insert: "#8ee0b5",
    visual: "#b9a3e3",
    error: "#e07070",
    warning: "#e6bf7b",
    gitAdd: "#8ee0b5",
    gitMod: "#7ec4e0",
    gitDel: "#e07070",
    statusNormal: "#7ec4e0",
    statusInsert: "#8ee0b5",
    statusVisual: "#b9a3e3",
    statusReplace: "#e07070",
    statusTerminal: "#e6bf7b",
    statusRead: "#7ec4e0",
    statusView: "#6cb6d9",
    statusError: "#e07070",
    statusWarning: "#e6bf7b",
  },
  syntax: {
    fg: "#eef4fc",
    comment: "#586985",
    keyword: "#b9a3e3",
    fn: "#7ec4e0",
    string: "#8ee0b5",
    number: "#e6bf7b",
    type: "#6cb6d9",
    constant: "#e6bf7b",
    operator: "#7ec4e0",
    punct: "#9cb0cc",
    special: "#e6bf7b",
    field: "#7ec4e0",
    param: "#eef4fc",
    error: "#e07070",
    cursor: "#eef4fc",
    selection: "rgb(126 196 224 / 0.2)",
    lineHighlight: "rgb(238 244 252 / 0.05)",
  },
  terminal: {
    foreground: "#eef4fc",
    cursor: "#eef4fc",
    selectionBackground: "#7ec4e033",
    black: "#11141c",
    red: "#e07070",
    green: "#8ee0b5",
    yellow: "#e6bf7b",
    blue: "#7ec4e0",
    magenta: "#b9a3e3",
    cyan: "#6cb6d9",
    white: "#eef4fc",
    brightBlack: "#586985",
    brightRed: "#e07070",
    brightGreen: "#8ee0b5",
    brightYellow: "#e6bf7b",
    brightBlue: "#7ec4e0",
    brightMagenta: "#b9a3e3",
    brightCyan: "#6cb6d9",
    brightWhite: "#ffffff",
  },
};

// Near-black with a slight blue, neutral greys for lines and text; the mode colors come from the star-chart mockups.
const sternklar: Theme = {
  ui: {
    bg0: "#0d1017",
    bgSidebar: "#0d1017",
    bgTabs: "#0d1017",
    tab: "transparent",
    tabActive: "#0a0c12",
    bg1: "#0a0c12",
    bg2: "#0a0c12",
    bg3: "#262a36",
    hover: "rgb(255 255 255 / 0.06)",
    overlay: "#131722",
    edge: "rgb(255 255 255 / 0.08)",
    edgeSplit: "rgb(255 255 255 / 0.08)",
    edgeOverlay: "rgb(255 255 255 / 0.14)",
    fg1: "#ececee",
    fg2: "#a8a8ae",
    fg3: "#8c8c94",
    fg4: "#7c7c84",
    accent: "#b9cdf5",
    insert: "#9fe0c0",
    visual: "#c9b6f2",
    error: "#f09aa5",
    warning: "#ecd08a",
    gitAdd: "#9fe0c0",
    gitMod: "#d9c795",
    gitDel: "#f09aa5",
    statusNormal: "#b9cdf5",
    statusInsert: "#9fe0c0",
    statusVisual: "#c9b6f2",
    statusReplace: "#f09aa5",
    statusTerminal: "#f2b98a",
    statusRead: "#8fcfe6",
    statusView: "#9fb4f5",
    statusError: "#f09aa5",
    statusWarning: "#ecd08a",
  },
  syntax: {
    ...ayazFrost.syntax,
    fg: "#ececee",
    comment: "#6f7482",
    keyword: "#9fb4f5",
    fn: "#8fcfe6",
    string: "#9fd4b4",
    number: "#e3cfa1",
    type: "#e3cfa1",
    constant: "#e3cfa1",
    special: "#e3cfa1",
    selection: "rgb(185 205 245 / 0.2)",
  },
  terminal: ayazFrost.terminal,
};

export const BUILTIN_THEMES: Record<string, Theme> = {
  frostnacht,
  graphite,
  kanagawa,
  "tokyo-night": tokyoNight,
  "catppuccin-mocha": catppuccinMocha,
  "gruvbox-dark": gruvboxDark,
  paper,
  iceberg,
  nord,
  poimandres,
  "ayaz-frost": ayazFrost,
  sternklar,
};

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

import { backend } from "./backend";
import { extOf } from "../lang/ext";
import { packFormatter } from "../lang/packs";
import { setUserServers, type UserServer } from "../lang/userServers";
import { applyIconPack, installIconPacks, type PackIconFile } from "../theme/iconPacks";
import { adapters } from "./tests";
import {
  applyTheme,
  DEFAULT_THEME,
  installedThemes,
  isBuiltinTheme,
  parseThemeSpecs,
  resolveTheme,
  themeNames,
  type PackThemeFile,
  type ThemeSpec,
} from "../theme/themes";

// settings.json next to keymap.json. Read at start and again whenever it is saved (like the keymap).
// "languages" is keyed by file extension ("go", "md", "ts") and overrides the global values for those files:
//   { "font": "JetBrains Mono", "fontSize": 14, "tabWidth": 4, "languages": { "ts": { "tabWidth": 2 } } }

// Looks of the rendered Markdown view (editor/mdskins.css), first is the default.
export const MD_SKINS = ["github", "kairo", "document", "compact", "wide"] as const;
const isSkin = (v: unknown): v is (typeof MD_SKINS)[number] => (MD_SKINS as readonly unknown[]).includes(v);

// Where the which-key hints show after <Space>: one line over the status line, a bar above it, or a column at the side. First is the default.
export const WHICH_KEY = ["line", "bar", "column"] as const;
export const NEW_PANE = ["right", "down", "auto"] as const;
export const WORKSPACE_LAYOUTS = ["editor", "terminal-below", "terminal-right"] as const;
export const MAX_PANE_GAP = 24;
// "delay": about a second after the last change. "blur": when the window loses the focus.
export const AUTO_SAVE = ["off", "delay", "blur"] as const;

// Where ghost completion gets its text: Copilot through its own LSP client, or any OpenAI-compatible endpoint
// (Ollama, Codestral) with a key in the keychain.
export const GHOST_PROVIDERS = ["copilot", "openai-compatible"] as const;
export type GhostProviderName = (typeof GHOST_PROVIDERS)[number];

// The endpoints the settings offer as a start: Ollama runs on this machine and needs no key, Codestral is a hosted
// one that does.
export const GHOST_ENDPOINTS = [
  { endpoint: "http://localhost:11434", model: "qwen2.5-coder:1.5b", label: "Ollama" },
  { endpoint: "https://codestral.mistral.ai/v1/fim/completions", model: "codestral-latest", label: "Mistral Codestral" },
] as const;

// The Markdown elements the live view can show rendered ("hybrid"); the others stay source ("editor").
export const MD_ELEMENTS = ["headings", "text", "links", "lists", "code", "tables", "images"] as const;
export type MdElement = (typeof MD_ELEMENTS)[number];

export interface FileSettings {
  tabWidth: number; // shown width of a tab, and the indent unless tabs is on
  tabs: boolean; // indent with tabs
  wrap: boolean; // line wrap until <Space>uw toggles it
  formatOnSave: boolean; // through the language server or external formatter
  formatter?: string; // external formatter command (stdin -> stdout), ${file} expands to the file path
}

// How the agent signs in: "auto" leaves the environment as it is, "login" uses the agent's own account login, "apikey"
// the key in the system keychain.
export const AGENT_AUTH = ["auto", "login", "apikey"] as const;
export type AgentAuth = (typeof AGENT_AUTH)[number];

// One MCP server for the agent. Unchecked on purpose: entries without a name or command are skipped with a note when
// the session starts (acpMcpServers), not refused with the whole file.
export interface McpServerSetting {
  name?: unknown;
  command?: unknown;
  args?: unknown;
  env?: unknown; // { NAME: "value" }
  type?: unknown; // "http" for a URL server
  url?: unknown;
  headers?: unknown; // { Name: "value" }
}

export const KEYMAP_PRESETS = ["default", "vscode"] as const;
export const PACKAGE_MANAGERS = ["npm", "pnpm", "bun"] as const;

export interface Settings extends FileSettings {
  font: string; // put in front of the built-in monospace fonts, which stay as fallbacks (Nerd Font glyphs)
  fontSize: number; // editor and terminal, in px
  terminalFontSize?: number; // the terminal's own, if it should differ from fontSize
  ligatures: boolean; // the editor font's ligatures (!=, :=, >=); the terminal draws its own glyphs
  inlayHints: boolean; // parameter names and types from the language server, inline
  semanticTokens: boolean; // the language server's token types colour the code over the syntax highlighting
  stickyScroll: boolean; // the functions and classes that scrolled out of view stay on top
  minimap: boolean; // the file at a glance on the right edge of the editor
  autoSave: (typeof AUTO_SAVE)[number]; // writes changed files without :w, never formatting them
  saveBeforeRun: boolean; // tasks and tests write unsaved files first (Vim's 'autowrite')
  prose: boolean; // spelling and grammar check in Markdown, Typst and text files through harper-ls
  // the file path and the functions around the cursor, on top of the editor
  breadcrumb: boolean;
  sidebar: "left" | "right"; // the file tree's side of the window
  newPane: (typeof NEW_PANE)[number]; // where a pane goes that no command gave a direction ("auto": along the longer side)
  paneGap: number; // px between panes
  workspaceLayouts: (typeof WORKSPACE_LAYOUTS)[number][]; // how workspace 1, 2, … starts
  gitHistory: boolean; // the Git tab's History page
  restoreFolder: boolean; // the first window reopens the last folder instead of the start page
  // who last changed the cursor line, above it (<Space>ub)
  inlineBlame: boolean;
  whichKey: (typeof WHICH_KEY)[number]; // where the which-key hints show
  markdownSkin: (typeof MD_SKINS)[number]; // the look of the rendered Markdown view (<Space>ms picks one)
  markdownHybrid: MdElement[]; // the elements the live view renders; the rest stays source
  markdownReadingMode: "smart" | "always" | "never"; // how markdown files open: "smart" (edit if newly created/modified, read if opened after inactivity), "always" (always reading mode), "never" (always edit mode)
  markdownReadingTimeout: number; // in seconds, default 300 (5 minutes): if a markdown file hasn't been edited/created within this time, open in reading mode
  vim: boolean; // enable Neovim modal editing; when false, uses standard modeless editing
  keymapPreset: (typeof KEYMAP_PRESETS)[number]; // bindings between the built-in ones and keymap.json ("vscode": VS Code's chords)
  packageManager: (typeof PACKAGE_MANAGERS)[number]; // what "Install" uses for a language server from the npm registry
  onboarded?: boolean; // set by the first-start page; absent means it still shows (not part of DEFAULTS)
  glass?: boolean; // optional translucent chrome/overlays; solid is the default
  glassOpacity: number; // 0.3 (see-through) to 1: how much of the glass surfaces' colour is left
  theme: string; // a built-in theme (see theme/themes.ts) or one of "themes"
  iconPack: string; // the icon pack in use: "" is the editor's own glyphs, else the id of an installed pack
  themeFollowsSystem: boolean; // pick themeLight or themeDark by the OS appearance
  themeLight: string; // the theme while the system is light
  themeDark: string; // the theme while the system is dark
  themes: Record<string, ThemeSpec>; // your own, each on top of another ("extends"), by name
  statusColors: Partial<Record<StatusColor, string>>; // hex colors over tokens.css --status-*
  tasks: Record<string, string>; // name → shell command, run with <Space>rr in the folder
  tests: Record<string, string>; // test adapter id ("go") → command template, replaces the built-in test command
  servers: Record<string, UserServer>; // server name → command and file extensions for custom LSP servers
  agent: { command: string; auth: AgentAuth; mcpServers: McpServerSetting[] }; // the ACP agent <Space>I talks to: a shell command that speaks ACP on stdio
  ghost: {
    enabled: boolean;
    delayMs: number;
    provider: GhostProviderName;
    endpoint: string; // the OpenAI-compatible endpoint (Ollama, Codestral); only for that provider
    model: string; // the model to ask there
  }; // grey completion ahead of the cursor: on/off, the pause before it asks, where the text comes from
  debugProgram?: string; // custom binary path for debugging (e.g. for lldb-dap)
  languages: Record<string, Partial<FileSettings>>;
}

export const STATUS_COLORS = [
  "normal",
  "insert",
  "visual",
  "replace",
  "standard",
  "terminal",
  "read",
  "view",
  "error",
  "warning",
] as const;
export type StatusColor = (typeof STATUS_COLORS)[number];

export const DEFAULTS: Settings = {
  font: "",
  fontSize: 13,
  ligatures: true,
  inlayHints: false,
  semanticTokens: true,
  stickyScroll: true,
  minimap: false,
  autoSave: "off",
  saveBeforeRun: true,
  prose: false,
  breadcrumb: true,
  sidebar: "left",
  newPane: "right",
  paneGap: 0,
  workspaceLayouts: [],
  gitHistory: true,
  restoreFolder: true,
  inlineBlame: false,
  whichKey: "line",
  markdownSkin: "github",
  markdownHybrid: ["tables", "code"],
  markdownReadingMode: "smart",
  markdownReadingTimeout: 300,
  vim: true,
  keymapPreset: "default",
  packageManager: "npm",
  glassOpacity: 1,
  theme: DEFAULT_THEME,
  iconPack: "",
  themeFollowsSystem: false,
  themeLight: "paper",
  themeDark: DEFAULT_THEME,
  themes: {},
  statusColors: {},
  tasks: {},
  tests: {},
  servers: {},
  agent: { command: "npx -y @agentclientprotocol/claude-agent-acp", auth: "auto", mcpServers: [] },
  ghost: { enabled: false, delayMs: 300, provider: "copilot", endpoint: "", model: "" },
  tabWidth: 4,
  tabs: false,
  wrap: false,
  formatOnSave: false,
  languages: {
    go: { tabs: true, formatOnSave: true },
    c: { formatOnSave: true },
    h: { formatOnSave: true },
    cc: { formatOnSave: true },
    cpp: { formatOnSave: true },
    cxx: { formatOnSave: true },
    hh: { formatOnSave: true },
    hpp: { formatOnSave: true },
    hxx: { formatOnSave: true },
    // run by :w only with formatOnSave on, and by the manual format command; the Go side holds the same table
    sh: { formatter: "shfmt" },
    bash: { formatter: "shfmt" },
    md: { wrap: true },
    typ: { wrap: true, formatOnSave: true },
    tex: { wrap: true },
    txt: { wrap: true },
  },
};

const TYPES: Record<keyof FileSettings, string> = {
  tabWidth: "number",
  tabs: "boolean",
  wrap: "boolean",
  formatOnSave: "boolean",
  formatter: "string",
};

function checkFile(o: Record<string, unknown>, where: string) {
  for (const [k, v] of Object.entries(o)) {
    const t = TYPES[k as keyof FileSettings];
    if (!t) {
      throw new Error(`${where}: unknown setting "${k}"`);
    }
    if (typeof v !== t) {
      throw new Error(`${where}: "${k}" must be a ${t}`);
    }
    if (k === "tabWidth" && !(Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 16)) {
      throw new Error(`${where}: "tabWidth" must be a whole number from 1 to 16`);
    }
  }
}

// settings.json and keymap.json may hold // and /* */ comments and trailing commas, like VS Code's. Strips them.
export function stripJsonc(text: string): string {
  return strip(strip(text, false), true);
}

const TRAILING_COMMA = /\s*[}\]]/y;

// One pass: comments, or (once they are gone) trailing commas.
function strip(text: string, commas: boolean): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        j += text[j] === "\\" ? 2 : 1;
      }
      out += text.slice(i, j + 1);
      i = j;
    } else if (commas) {
      TRAILING_COMMA.lastIndex = i + 1;
      if (c !== "," || !TRAILING_COMMA.test(text)) {
        out += c;
      }
    } else if (c === "/" && text[i + 1] === "/") {
      while (i + 1 < text.length && text[i + 1] !== "\n") {
        i++;
      }
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  return out;
}

// Checks settings.json; returns the settings on top of the defaults or throws with a message for the status line.
export function parseSettings(json: string): Settings {
  let data: unknown;
  try {
    data = JSON.parse(stripJsonc(json));
  } catch (e) {
    throw new Error(`settings.json: ${e instanceof Error ? e.message : e}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("settings.json: expected an object");
  }
  const {
    font,
    fontSize,
    terminalFontSize,
    ligatures,
    inlayHints,
    semanticTokens,
    stickyScroll,
    minimap,
    autoSave,
    saveBeforeRun,
    prose,
    breadcrumb,
    sidebar,
    newPane,
    paneGap,
    workspaceLayouts,
    gitHistory,
    restoreFolder,
    inlineBlame,
    // read by earlier versions; the corners replaced the status line
    statusline: _oldStatusline,
    whichKey,
    markdownSkin,
    markdownHybrid,
    markdownReadingMode,
    markdownReadingTimeout,
    vim,
    keymapPreset,
    packageManager,
    onboarded,
    glass,
    glassOpacity,
    theme,
    iconPack,
    themeFollowsSystem,
    themeLight,
    themeDark,
    themes,
    statusColors,
    tasks,
    tests,
    servers,
    agent,
    ghost,
    languages,
    ...file
  } = data as Record<string, unknown>;
  if (font !== undefined && typeof font !== "string") {
    throw new Error('settings.json: "font" must be a string');
  }
  if (inlayHints !== undefined && typeof inlayHints !== "boolean") {
    throw new Error('settings.json: "inlayHints" must be a boolean');
  }
  for (const [name, v] of Object.entries({
    ligatures,
    semanticTokens,
    stickyScroll,
    minimap,
    saveBeforeRun,
    prose,
    breadcrumb,
    glass,
    vim,
    onboarded,
    gitHistory,
    restoreFolder,
    inlineBlame,
  })) {
    if (v !== undefined && typeof v !== "boolean") {
      throw new Error(`settings.json: "${name}" must be a boolean`);
    }
  }
  if (keymapPreset !== undefined && !(KEYMAP_PRESETS as readonly unknown[]).includes(keymapPreset)) {
    throw new Error(`settings.json: "keymapPreset" must be one of ${KEYMAP_PRESETS.join(", ")}`);
  }
  if (packageManager !== undefined && !(PACKAGE_MANAGERS as readonly unknown[]).includes(packageManager)) {
    throw new Error(`settings.json: "packageManager" must be one of ${PACKAGE_MANAGERS.join(", ")}`);
  }
  if (glassOpacity !== undefined && (typeof glassOpacity !== "number" || glassOpacity < 0.3 || glassOpacity > 1)) {
    throw new Error('settings.json: "glassOpacity" must be a number from 0.3 to 1');
  }
  if (sidebar !== undefined && sidebar !== "left" && sidebar !== "right") {
    throw new Error('settings.json: "sidebar" must be "left" or "right"');
  }
  if (autoSave !== undefined && !(AUTO_SAVE as readonly unknown[]).includes(autoSave)) {
    throw new Error(`settings.json: "autoSave" must be one of ${AUTO_SAVE.join(", ")}`);
  }
  if (newPane !== undefined && !(NEW_PANE as readonly unknown[]).includes(newPane)) {
    throw new Error(`settings.json: "newPane" must be one of ${NEW_PANE.join(", ")}`);
  }
  if (paneGap !== undefined && !(typeof paneGap === "number" && paneGap >= 0 && paneGap <= MAX_PANE_GAP)) {
    throw new Error(`settings.json: "paneGap" must be a number from 0 to ${MAX_PANE_GAP}`);
  }
  const layouts: readonly unknown[] = WORKSPACE_LAYOUTS;
  if (
    workspaceLayouts !== undefined &&
    !(Array.isArray(workspaceLayouts) && workspaceLayouts.every((l) => layouts.includes(l)))
  ) {
    throw new Error(`settings.json: "workspaceLayouts" must be a list of ${WORKSPACE_LAYOUTS.join(", ")}`);
  }
  if (whichKey !== undefined && !(WHICH_KEY as readonly unknown[]).includes(whichKey)) {
    throw new Error(`settings.json: "whichKey" must be one of ${WHICH_KEY.join(", ")}`);
  }
  if (markdownSkin !== undefined && !isSkin(markdownSkin)) {
    throw new Error(`settings.json: "markdownSkin" must be one of ${MD_SKINS.join(", ")}`);
  }
  if (
    markdownHybrid !== undefined &&
    (!Array.isArray(markdownHybrid) || markdownHybrid.some((e) => !(MD_ELEMENTS as readonly unknown[]).includes(e)))
  ) {
    throw new Error(`settings.json: "markdownHybrid" must be a list of ${MD_ELEMENTS.join(", ")}`);
  }
  if (
    markdownReadingMode !== undefined &&
    markdownReadingMode !== "smart" &&
    markdownReadingMode !== "always" &&
    markdownReadingMode !== "never"
  ) {
    throw new Error('settings.json: "markdownReadingMode" must be "smart", "always" or "never"');
  }
  if (markdownReadingTimeout !== undefined && (typeof markdownReadingTimeout !== "number" || markdownReadingTimeout < 0)) {
    throw new Error('settings.json: "markdownReadingTimeout" must be a non-negative number of seconds');
  }
  if (theme !== undefined && typeof theme !== "string") {
    throw new Error('settings.json: "theme" must be a theme name');
  }
  if (iconPack !== undefined && typeof iconPack !== "string") {
    throw new Error('settings.json: "iconPack" must be a string');
  }
  if (themeFollowsSystem !== undefined && typeof themeFollowsSystem !== "boolean") {
    throw new Error('settings.json: "themeFollowsSystem" must be true or false');
  }
  for (const [key, value] of [
    ["themeLight", themeLight],
    ["themeDark", themeDark],
  ] as const) {
    if (value !== undefined && typeof value !== "string") {
      throw new Error(`settings.json: "${key}" must be a theme name`);
    }
  }
  const specs = themes === undefined ? {} : parseThemeSpecs(themes);
  const known = { ...packSpecs, ...specs };
  // A pack from <config>/themes, read before settings.json, may be the one "theme" names.
  resolveTheme((theme as string | undefined) ?? DEFAULT_THEME, known); // an unknown theme or a circle fails here
  // A follow-system slot whose pack went away falls back to its default instead of discarding the whole file;
  // a valid "theme" and the other slot stay. (Type errors were already rejected above.)
  const slotName = (name: string | undefined, fallback: string) => {
    const wanted = name ?? fallback;
    try {
      resolveTheme(wanted, known);
      return wanted;
    } catch {
      return fallback;
    }
  };
  const lightName = slotName(themeLight as string | undefined, DEFAULTS.themeLight);
  const darkName = slotName(themeDark as string | undefined, DEFAULTS.themeDark);
  // A settings theme may extend a pack that is gone or misspell it. It stays in "themes" so the Themes page can name
  // the problem; only the theme in use has to resolve here (a vanished one falls back in parseWithoutTheme).
  if (statusColors !== undefined) {
    if (!statusColors || typeof statusColors !== "object" || Array.isArray(statusColors)) {
      throw new Error('settings.json: "statusColors" must be an object');
    }
    for (const [k, v] of Object.entries(statusColors)) {
      if (!(STATUS_COLORS as readonly string[]).includes(k)) {
        throw new Error(`settings.json: unknown status color "${k}", one of ${STATUS_COLORS.join(", ")}`);
      }
      if (typeof v !== "string" || !/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) {
        throw new Error(`settings.json: statusColors.${k} must be a hex color like "#7e9cd8"`);
      }
    }
  }
  if (tasks !== undefined) {
    if (!tasks || typeof tasks !== "object" || Array.isArray(tasks)) {
      throw new Error('settings.json: "tasks" must be an object of name → command');
    }
    for (const [k, v] of Object.entries(tasks)) {
      if (typeof v !== "string") {
        throw new Error(`settings.json: tasks.${k} must be a command (a string)`);
      }
    }
  }
  if (tests !== undefined) {
    if (!tests || typeof tests !== "object" || Array.isArray(tests)) {
      throw new Error('settings.json: "tests" must be an object of adapter → command');
    }
    for (const [k, v] of Object.entries(tests)) {
      if (!adapters.some((a) => a.id === k)) {
        throw new Error(`settings.json: tests.${k} is not a test adapter (${adapters.map((a) => a.id).join(", ")})`);
      }
      if (typeof v !== "string") {
        throw new Error(`settings.json: tests.${k} must be a command (a string)`);
      }
    }
  }
  if (ghost !== undefined) {
    const g = ghost as { enabled?: unknown; delayMs?: unknown; provider?: unknown; endpoint?: unknown; model?: unknown } | null;
    if (!g || typeof g !== "object" || Array.isArray(g)) {
      throw new Error(
        'settings.json: "ghost" must be { "enabled": true, "delayMs": 300, "provider": "copilot", "endpoint": "", "model": "" }',
      );
    }
    for (const k of Object.keys(g)) {
      if (k !== "enabled" && k !== "delayMs" && k !== "provider" && k !== "endpoint" && k !== "model") {
        throw new Error(`settings.json: ghost: unknown setting "${k}"`);
      }
    }
    if (g.enabled !== undefined && typeof g.enabled !== "boolean") {
      throw new Error('settings.json: "ghost.enabled" must be a boolean');
    }
    if (g.delayMs !== undefined && (typeof g.delayMs !== "number" || !(g.delayMs >= 0 && g.delayMs <= 5000))) {
      throw new Error('settings.json: "ghost.delayMs" must be a number of milliseconds from 0 to 5000');
    }
    if (g.provider !== undefined && !GHOST_PROVIDERS.includes(g.provider as GhostProviderName)) {
      throw new Error(`settings.json: "ghost.provider" must be one of ${GHOST_PROVIDERS.map((p) => `"${p}"`).join(", ")}`);
    }
    if (g.endpoint !== undefined && typeof g.endpoint !== "string") {
      throw new Error('settings.json: "ghost.endpoint" must be a string');
    }
    if (g.model !== undefined && typeof g.model !== "string") {
      throw new Error('settings.json: "ghost.model" must be a string');
    }
  }
  if (agent !== undefined) {
    const cmd = (agent as { command?: unknown } | null)?.command;
    if (typeof cmd !== "string" || !cmd.trim()) {
      throw new Error('settings.json: "agent": must be { "command": "<a shell command>" }');
    }
    const auth = (agent as { auth?: unknown }).auth;
    if (auth !== undefined && !AGENT_AUTH.includes(auth as AgentAuth)) {
      throw new Error(`settings.json: "agent.auth" must be one of ${AGENT_AUTH.map((a) => `"${a}"`).join(", ")}`);
    }
    const mcp = (agent as { mcpServers?: unknown }).mcpServers;
    if (mcp !== undefined && !Array.isArray(mcp)) {
      throw new Error('settings.json: "agent.mcpServers" must be a list');
    }
  }
  if (servers !== undefined && (!servers || typeof servers !== "object" || Array.isArray(servers))) {
    throw new Error('settings.json: "servers" must be an object');
  }
  const userServers: Record<string, UserServer> = {};
  for (const [name, raw] of Object.entries((servers ?? {}) as Record<string, unknown>)) {
    if (!name.trim()) {
      throw new Error('settings.json: "servers" keys must not be empty');
    }
    if (name === "__proto__") {
      throw new Error(`settings.json: servers.${name} is not a valid server name`);
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`settings.json: servers.${name} must be an object`);
    }
    const s = raw as Record<string, unknown>;
    for (const k of Object.keys(s)) {
      if (k !== "command" && k !== "extensions" && k !== "languageId") {
        throw new Error(`settings.json: servers.${name} has unknown setting "${k}"`);
      }
    }
    if (typeof s.command !== "string" || !s.command.trim()) {
      throw new Error(`settings.json: servers.${name}.command must be a non-empty string`);
    }
    if (!Array.isArray(s.extensions) || s.extensions.length === 0) {
      throw new Error(`settings.json: servers.${name}.extensions must be a non-empty array of extensions`);
    }
    for (const ext of s.extensions) {
      if (typeof ext !== "string" || !ext || ext.includes(".") || ext !== ext.toLowerCase() || /\s|\//.test(ext)) {
        throw new Error(`settings.json: servers.${name}.extensions must be lowercase extensions without a dot`);
      }
    }
    if (s.languageId !== undefined && (typeof s.languageId !== "string" || !s.languageId.trim())) {
      throw new Error(`settings.json: servers.${name}.languageId must be a non-empty string`);
    }
    userServers[name] = {
      command: s.command,
      extensions: [...(s.extensions as string[])],
      ...(s.languageId !== undefined && { languageId: s.languageId as string }),
    };
  }
  for (const [k, v] of Object.entries({ fontSize, terminalFontSize })) {
    if (v !== undefined && !(typeof v === "number" && v >= 6 && v <= 48)) {
      throw new Error(`settings.json: "${k}" must be a number from 6 to 48`);
    }
  }
  checkFile(file, "settings.json");
  if (languages !== undefined && (!languages || typeof languages !== "object" || Array.isArray(languages))) {
    throw new Error('settings.json: "languages" must be an object keyed by file extension');
  }
  const langs: Record<string, Partial<FileSettings>> = { ...DEFAULTS.languages };
  for (const [ext, o] of Object.entries((languages ?? {}) as Record<string, unknown>)) {
    if (!o || typeof o !== "object" || Array.isArray(o)) {
      throw new Error(`settings.json: languages.${ext} must be an object`);
    }
    checkFile(o as Record<string, unknown>, `settings.json languages.${ext}`);
    langs[ext.toLowerCase()] = { ...langs[ext.toLowerCase()], ...o };
  }
  return {
    ...DEFAULTS,
    ...(file as Partial<FileSettings>),
    ...(font !== undefined && { font }),
    ...(fontSize !== undefined && { fontSize: fontSize as number }), // checked above
    ...(terminalFontSize !== undefined && { terminalFontSize: terminalFontSize as number }),
    ...(ligatures !== undefined && { ligatures: ligatures as boolean }), // checked above
    ...(gitHistory !== undefined && { gitHistory: gitHistory as boolean }), // checked above
    ...(restoreFolder !== undefined && { restoreFolder: restoreFolder as boolean }), // checked above
    // checked above
    ...(inlineBlame !== undefined && { inlineBlame: inlineBlame as boolean }),
    ...(inlayHints !== undefined && { inlayHints }),
    ...(semanticTokens !== undefined && { semanticTokens: semanticTokens as boolean }), // checked above
    ...(stickyScroll !== undefined && { stickyScroll: stickyScroll as boolean }),
    ...(minimap !== undefined && { minimap: minimap as boolean }),
    ...(autoSave !== undefined && { autoSave: autoSave as Settings["autoSave"] }), // checked above
    ...(saveBeforeRun !== undefined && { saveBeforeRun: saveBeforeRun as boolean }),
    ...(prose !== undefined && { prose: prose as boolean }),
    ...(breadcrumb !== undefined && { breadcrumb: breadcrumb as boolean }),
    ...(sidebar !== undefined && { sidebar }),
    ...(newPane !== undefined && { newPane: newPane as Settings["newPane"] }), // checked above
    ...(paneGap !== undefined && { paneGap: paneGap as number }),
    ...(workspaceLayouts !== undefined && { workspaceLayouts: workspaceLayouts as Settings["workspaceLayouts"] }),
    ...(whichKey !== undefined && { whichKey: whichKey as Settings["whichKey"] }), // checked above
    ...(markdownSkin !== undefined && { markdownSkin }),
    ...(markdownHybrid !== undefined && { markdownHybrid: [...new Set(markdownHybrid as MdElement[])] }), // checked above
    ...(markdownReadingMode !== undefined && { markdownReadingMode: markdownReadingMode as "smart" | "always" | "never" }),
    ...(markdownReadingTimeout !== undefined && { markdownReadingTimeout: markdownReadingTimeout as number }),
    ...(vim !== undefined && { vim: vim as boolean }),
    ...(keymapPreset !== undefined && { keymapPreset: keymapPreset as Settings["keymapPreset"] }), // checked above
    ...(packageManager !== undefined && { packageManager: packageManager as Settings["packageManager"] }), // checked above
    ...(onboarded !== undefined && { onboarded: onboarded as boolean }), // checked above
    ...(glass !== undefined && { glass: glass as boolean }),
    ...(glassOpacity !== undefined && { glassOpacity: glassOpacity as number }),
    ...(theme !== undefined && { theme: theme as string }), // checked above
    ...(iconPack !== undefined && { iconPack: iconPack as string }), // checked above; unknown names fall back later
    ...(themeFollowsSystem !== undefined && { themeFollowsSystem: themeFollowsSystem as boolean }), // checked above
    ...(themeLight !== undefined && { themeLight: lightName }), // a vanished pack fell back to the default
    ...(themeDark !== undefined && { themeDark: darkName }), // a vanished pack fell back to the default
    themes: specs,
    ...(statusColors !== undefined && { statusColors: statusColors as Settings["statusColors"] }), // checked above
    ...(tasks !== undefined && { tasks: tasks as Settings["tasks"] }), // checked above
    ...(tests !== undefined && { tests: tests as Settings["tests"] }), // checked above
    servers: userServers,
    ...(agent !== undefined && {
      agent: {
        command: (agent as { command: string }).command.trim(),
        auth: ((agent as { auth?: AgentAuth }).auth ?? DEFAULTS.agent.auth) as AgentAuth,
        mcpServers: ((agent as { mcpServers?: unknown[] }).mcpServers ?? []).filter(
          (m): m is McpServerSetting => !!m && typeof m === "object",
        ),
      },
    }), // checked above
    ...(ghost !== undefined && { ghost: { ...DEFAULTS.ghost, ...(ghost as Partial<Settings["ghost"]>) } }), // checked above
    languages: langs,
  };
}

let current = DEFAULTS;
let problem = "";
let packSpecs: Record<string, ThemeSpec> = {}; // the themes installed under <config>/themes
let packProblems: Record<string, string> = {}; // id → why that pack is skipped
let packLabels: Record<string, string> = {}; // id → the name a pack gives itself
let glassOverride: boolean | null = null; // the transparency command
let proseOverride: boolean | null = null; // the prose check command (<Space>up)
let vimOverride: boolean | null = null; // the vim mode toggle override
let override = ""; // a theme picked with the theme command: kept until settings.json names another one
let fileTheme = DEFAULTS.theme;

// settings.json's own themes win over a pack with the same name (a pack may not use a built-in's name at all).
const allSpecs = () => ({ ...packSpecs, ...current.themes });

export const settings = () => current;
export const settingsError = () => problem; // why settings.json was ignored, "" if it wasn't
// The OS appearance: a light or a dark desktop, which the settings may follow with two themes.
export const systemIsDark = () =>
  typeof window === "undefined" || typeof window.matchMedia !== "function"
    ? true
    : window.matchMedia("(prefers-color-scheme: dark)").matches;
export const themeName = () =>
  override || (current.themeFollowsSystem ? (systemIsDark() ? current.themeDark : current.themeLight) : current.theme);
// Glass is on when the command said so, else as settings.json has it.
export const glassOn = () => glassOverride ?? !!current.glass;
// Prose check is on when <Space>up said so for this session, else as settings.json has it.
export const proseOn = () => proseOverride ?? current.prose;
export const availableThemes = () => themeNames(allSpecs());
export const themeSpecs = () => allSpecs();

// A theme as Settings lists it: the name it shows, whether it came as a pack, and why a pack is unusable.
export interface ThemeEntry {
  id: string;
  label: string;
  pack: boolean;
  problem?: string;
  note?: string; // a usable row's warning, e.g. a pack folder that was skipped under this built-in name
}

const prettyName = (id: string) =>
  id
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");

// Every theme the app can paint, built-ins first and then the packs. A pack that does not parse is in the list too, so
// the Themes page can say why instead of leaving a folder invisible.
export function themeList(): ThemeEntry[] {
  const ids = themeNames(allSpecs());
  for (const id of Object.keys(packProblems)) {
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }
  // A settings.json theme may extend a pack that is gone or misspelt; it stays listed, with the reason it cannot paint.
  const whyUnresolved = (id: string) => {
    try {
      resolveTheme(id, allSpecs());
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  return ids.map((id) => {
    const fromSettings = Object.prototype.hasOwnProperty.call(current.themes, id);
    // A pack folder may not take a built-in's name; its problem never makes the built-in unusable, but its reason
    // stays next to the row instead of disappearing with the folder.
    if (isBuiltinTheme(id)) {
      const why = packProblems[id];
      return {
        id,
        label: prettyName(id),
        pack: false,
        ...(why ? { note: `Skipped pack folder: ${why}` } : {}),
      };
    }
    // A settings.json theme wins over a pack with the same id: that theme stays usable, and the skipped folder's
    // reason is a note, not a blocking problem.
    const why = packProblems[id];
    const broken = fromSettings ? whyUnresolved(id) : undefined;
    return {
      id,
      label: fromSettings ? prettyName(id) : (packLabels[id] ?? prettyName(id)),
      pack: !fromSettings && (id in packSpecs || id in packProblems),
      ...(broken ? { problem: broken } : {}),
      ...(why && !fromSettings ? { problem: why } : {}),
      ...(why && fromSettings ? { note: `Skipped pack folder: ${why}` } : {}),
    };
  });
}

const VIM_KEY = "ayaz.vim";
const VIM_FILE_KEY = "ayaz.vim.file"; // settings.json's "vim" at the last load
export function isVim(): boolean {
  if (vimOverride !== null) {
    return vimOverride;
  }
  try {
    const v = localStorage.getItem(VIM_KEY);
    if (v === "on" || v === "off") {
      return v === "on";
    }
  } catch {
    /* storage fallback */
  }
  return current.vim;
}

export function setVim(on: boolean): void {
  vimOverride = on;
  try {
    localStorage.setItem(VIM_KEY, on ? "on" : "off");
  } catch {
    /* storage fallback */
  }
}

export function toggleVim(): boolean {
  const next = !isVim();
  setVim(next);
  return next;
}

// Puts the theme on the page, then the colors of "statusColors" over it.
function paintTheme() {
  if (typeof document === "undefined") {
    return;
  }
  applyTheme(resolveTheme(themeName(), allSpecs()), glassOn());
  document.documentElement.toggleAttribute("data-glass", glassOn());
  // The glass shows the window's native backdrop, which macOS draws light or dark by the system: make it follow the theme.
  // With Follow system the window appearance is cleared, so WebKit keeps following the desktop's own appearance.
  void backend
    .setAppearance(current.themeFollowsSystem ? null : document.documentElement.style.colorScheme === "light")
    .catch(() => {});
  const root = document.documentElement.style;
  for (const k of STATUS_COLORS) {
    const c = current.statusColors[k];
    if (c) {
      root.setProperty(`--status-${k}`, c);
    }
  }
  // Open terminals take the new colors: panes, hidden ones and the floating shell.
  document.dispatchEvent?.(new Event("ayaz:theme"));
}

// The transparency command: on or off until settings.json is read again. Returns the new state.
export function toggleGlass(): boolean {
  glassOverride = !glassOn();
  paintTheme();
  return glassOverride;
}

// The prose check command (<Space>up): on or off for this session until settings.json is read again.
export function toggleProse(): boolean {
  proseOverride = !proseOn();
  return proseOverride;
}

// Reads the theme packs from <config>/themes (before settings.json, so "theme" may name one). A pack that cannot be
// used is remembered with its problem; when the active theme was one of them, the default takes over.
export function setThemePacks(packs: readonly PackThemeFile[]): Record<string, string> {
  const { specs, labels, problems } = installedThemes(packs);
  // Null prototypes: a pack id such as "constructor" must not read Object.prototype through a map lookup.
  packSpecs = Object.assign(Object.create(null), specs);
  packProblems = Object.assign(Object.create(null), problems);
  packLabels = Object.assign(
    Object.create(null),
    Object.fromEntries(packs.map((p) => [p.id, p.name?.trim() || prettyName(p.id)])),
  );
  for (const [id, label] of Object.entries(labels)) {
    packLabels[id] = label;
  }
  const available = availableThemes();
  if (override && !available.includes(override)) {
    override = "";
  }
  // A removed pack may sit in "theme" or in a follow-system slot: each falls back to its own default, so themeName()
  // and paintTheme() never resolve a name that is gone (with System on, resetting only "theme" would leave the slots).
  // A settings.json theme that extends the vanished pack fails the same way.
  const usable = (name: string, fallback: string) => {
    try {
      resolveTheme(name, allSpecs());
      return name;
    } catch {
      return fallback;
    }
  };
  const theme = usable(current.theme, DEFAULT_THEME);
  const themeLight = usable(current.themeLight, DEFAULTS.themeLight);
  const themeDark = usable(current.themeDark, DEFAULTS.themeDark);
  if (theme !== current.theme || themeLight !== current.themeLight || themeDark !== current.themeDark) {
    current = { ...current, theme, themeLight, themeDark };
  }
  if (typeof document !== "undefined") {
    paintTheme();
  }
  return packProblems;
}

// Reads the icon packs from <config>/icons (before settings.json, so "iconPack" may name one) and puts the one the
// settings name in use. A pack that cannot be used is remembered with its problem; the settings keep their name, so
// a removed pack falls back to the editor's own glyphs instead of discarding the file.
export function setIconPacks(packs: readonly PackIconFile[]): Record<string, string> {
  const { problems } = installIconPacks(packs);
  applyIconPack(current.iconPack);
  return problems;
}

// The theme command: this theme until settings.json names another one. Returns false for an unknown name.
export function setThemeOverride(name: string): boolean {
  if (!availableThemes().includes(name)) {
    return false;
  }
  try {
    resolveTheme(name, allSpecs()); // a settings theme whose base is gone cannot be painted
  } catch {
    return false;
  }
  override = name;
  paintTheme();
  return true;
}

// A preview (the theme picker's cursor) keeps the previous override; cancelling restores it, often "" so that a
// follow-system theme goes back to its slot.
export const themeOverride = () => override;
export function restoreThemeOverride(value: string): void {
  override = value;
  paintTheme();
}

// The editor's font and size as CSS variables: the file's, or a pick the first-start page shows before it is saved.
export function applyFont(font = current.font, size = current.fontSize): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement.style;
  root.setProperty("--editor-font-size", `${size}px`);
  root.removeProperty("--font-mono"); // back to the stylesheet's stack, so a reload doesn't stack fonts
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono");
  if (font) {
    root.setProperty("--font-mono", `"${font}", ${mono}`);
  }
}

// The settings for one file: its language's values over the global ones.
export function fileSettings(path: string | null, s = current): FileSettings {
  const l = path ? s.languages[extOf(path)] : undefined;
  // same order as resolveFormatter in Go: the language's own, then the language pack's, then the global one
  const pack = path ? packFormatter(extOf(path)) : undefined;
  return {
    tabWidth: s.tabWidth,
    tabs: s.tabs,
    wrap: s.wrap,
    formatOnSave: s.formatOnSave,
    ...(s.formatter !== undefined && { formatter: s.formatter }),
    ...(pack !== undefined && { formatter: pack }),
    ...l,
  };
}

let watchingSystem = false;
// A desktop that switches between light and dark mid-session must repaint when the settings follow it.
function watchSystem() {
  if (watchingSystem || typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return;
  }
  watchingSystem = true;
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (current.themeFollowsSystem) {
      paintTheme();
    }
  });
}

// Takes settings.json's text ("" for none); a broken file keeps what was there (the defaults at start) and
// settingsError says why. Only an unknown "theme" (a pack that went away) just falls back to the default theme.
// A vanished pack (or a typo) in "theme" must not discard the whole file: parse it again without "theme", so only
// the theme falls back to the default. Returns null when the file has another problem — then it stays ignored.
function parseWithoutTheme(text: string): Settings | null {
  try {
    const data = JSON.parse(stripJsonc(text)) as Record<string, unknown>;
    if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.theme !== "string") {
      return null;
    }
    delete data.theme;
    return parseSettings(JSON.stringify(data));
  } catch {
    return null;
  }
}

export function loadSettings(text: string) {
  try {
    current = text.trim() ? parseSettings(text) : DEFAULTS;
    problem = "";
  } catch (e) {
    const recovered = text.trim() ? parseWithoutTheme(text) : null;
    if (recovered) {
      current = recovered;
      problem = "";
    } else {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  setUserServers(current.servers);
  // A changed "iconPack" takes effect at once: the icons on the screen follow the pack.
  applyIconPack(current.iconPack);
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement.style;
  glassOverride = null;
  proseOverride = null;
  // The vim toggle holds until settings.json changes "vim" (like a picked theme), across restarts too.
  try {
    const seen = localStorage.getItem(VIM_FILE_KEY);
    if (seen !== null && seen !== String(current.vim)) {
      localStorage.removeItem(VIM_KEY);
      vimOverride = null;
    }
    localStorage.setItem(VIM_FILE_KEY, String(current.vim));
  } catch {
    vimOverride = null; // no storage: settings.json wins on every load
  }
  root.setProperty("--glass", String(current.glassOpacity));
  root.setProperty("--editor-ligatures", current.ligatures ? "normal" : "none");
  applyFont();
  if (current.theme !== fileTheme) {
    override = "";
  }
  fileTheme = current.theme;
  watchSystem();
  paintTheme();
}

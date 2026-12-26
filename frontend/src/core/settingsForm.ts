// The values the settings page's form edits, and the settings.json keys they stand for.
// Numbers are kept as text, so a half-typed value stays visible instead of snapping to 0.
import { AGENT_AUTH, DEFAULTS, MD_ELEMENTS, WHICH_KEY, type AgentAuth, type MdElement, type Settings } from "./settings";

// What the page calls the ways the agent can sign in, in the order of AGENT_AUTH.
export const AUTH_LABELS = ["Automatic", "Login", "API key"] as const;
export type AuthLabel = (typeof AUTH_LABELS)[number];
const authLabel = (a: AgentAuth) => AUTH_LABELS[AGENT_AUTH.indexOf(a)];

// The skins settings.json accepts, in the order the picker shows them.
export const MARKDOWN_SKINS: readonly Settings["markdownSkin"][] = ["github", "kairo"];

// The which-key layouts settings.json accepts, in the order the picker shows them.
export const WHICH_KEY_LAYOUTS: readonly Settings["whichKey"][] = WHICH_KEY;

export interface FormValues {
  font: string;
  fontSize: string;
  terminalFontSize: string; // "" = the editor's size
  ligatures: boolean;
  tabWidth: string;
  tabs: boolean;
  wrap: boolean;
  formatOnSave: boolean;
  inlayHints: boolean;
  semanticTokens: boolean;
  stickyScroll: boolean;
  breadcrumb: boolean;
  theme: string;
  iconPack: string;
  themeFollowsSystem: boolean;
  themeLight: string;
  themeDark: string;
  sidebar: "left" | "right";
  newPane: Settings["newPane"];
  autoSave: Settings["autoSave"];
  minimap: boolean;
  paneGap: string;
  workspaceLayouts: Settings["workspaceLayouts"]; // one per workspace
  gitHistory: boolean;
  restoreFolder: boolean;
  inlineBlame: boolean;
  glass: boolean;
  glassOpacity: string;
  whichKey: Settings["whichKey"];
  markdownSkin: Settings["markdownSkin"];
  markdownReadingMode: Settings["markdownReadingMode"];
  markdownReadingTimeout: string;
  markdownHybrid: MdElement[];
  vim: boolean;
  ghostEnabled: boolean;
  ghostDelay: string;
  ghostProvider: Settings["ghost"]["provider"];
  ghostEndpoint: string;
  ghostModel: string;
  packageManager: Settings["packageManager"];
  agentCommand: string; // not edited here: kept so the agent line is written whole
  agentAuth: AuthLabel;
}

export function fromSettings(s: Settings): FormValues {
  return {
    font: s.font,
    fontSize: String(s.fontSize),
    terminalFontSize: s.terminalFontSize === undefined ? "" : String(s.terminalFontSize),
    ligatures: s.ligatures,
    tabWidth: String(s.tabWidth),
    tabs: s.tabs,
    wrap: s.wrap,
    formatOnSave: s.formatOnSave,
    inlayHints: s.inlayHints,
    semanticTokens: s.semanticTokens,
    stickyScroll: s.stickyScroll,
    breadcrumb: s.breadcrumb,
    theme: s.theme,
    iconPack: s.iconPack,
    themeFollowsSystem: s.themeFollowsSystem,
    themeLight: s.themeLight,
    themeDark: s.themeDark,
    sidebar: s.sidebar,
    newPane: s.newPane,
    autoSave: s.autoSave,
    minimap: s.minimap,
    paneGap: String(s.paneGap),
    workspaceLayouts: Array.from({ length: 5 }, (_, i) => s.workspaceLayouts[i] ?? "editor"),
    gitHistory: s.gitHistory,
    restoreFolder: s.restoreFolder,
    inlineBlame: s.inlineBlame,
    glass: !!s.glass,
    glassOpacity: String(s.glassOpacity),
    whichKey: s.whichKey,
    markdownSkin: s.markdownSkin,
    markdownReadingMode: s.markdownReadingMode,
    markdownReadingTimeout: String(s.markdownReadingTimeout),
    markdownHybrid: [...s.markdownHybrid],
    vim: s.vim,
    ghostEnabled: s.ghost.enabled,
    ghostDelay: String(s.ghost.delayMs),
    ghostProvider: s.ghost.provider,
    ghostEndpoint: s.ghost.endpoint,
    ghostModel: s.ghost.model,
    packageManager: s.packageManager,
    agentCommand: s.agent.command,
    agentAuth: authLabel(s.agent.auth),
  };
}

// "" is no number: it becomes NaN, which JSON.stringify turns into null and parseSettings rejects with its own message.
const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));

// The keys whose value moved since the last load or save: only those are written, so an untouched line keeps whatever
// the file says (a spelled-out default included). undefined is "back to the default", which drops the line.
export function changedValues(
  now: Record<string, unknown | undefined>,
  before: Record<string, unknown | undefined>,
): Record<string, unknown | undefined> {
  const out: Record<string, unknown | undefined> = {};
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    if (JSON.stringify(now[key]) !== JSON.stringify(before[key])) {
      out[key] = now[key];
    }
  }
  return out;
}

// The list in the order of MD_ELEMENTS, so the same choice always writes the same line.
const hybridList = (on: readonly MdElement[]) => MD_ELEMENTS.filter((e) => on.includes(e));

// The top-level keys to write: undefined means "the default", which drops the line instead of spelling it out.
export function toChanges(f: FormValues): Record<string, unknown | undefined> {
  const fontSize = num(f.fontSize);
  const tabWidth = num(f.tabWidth);
  const timeout = num(f.markdownReadingTimeout);
  const opacity = num(f.glassOpacity);
  const ghostDelay = num(f.ghostDelay);
  const g = DEFAULTS.ghost;
  return {
    font: f.font.trim() === "" ? undefined : f.font,
    fontSize: fontSize === DEFAULTS.fontSize ? undefined : fontSize,
    terminalFontSize: f.terminalFontSize.trim() === "" ? undefined : num(f.terminalFontSize),
    ligatures: f.ligatures === DEFAULTS.ligatures ? undefined : f.ligatures,
    tabWidth: tabWidth === DEFAULTS.tabWidth ? undefined : tabWidth,
    tabs: f.tabs === DEFAULTS.tabs ? undefined : f.tabs,
    wrap: f.wrap === DEFAULTS.wrap ? undefined : f.wrap,
    formatOnSave: f.formatOnSave === DEFAULTS.formatOnSave ? undefined : f.formatOnSave,
    inlayHints: f.inlayHints === DEFAULTS.inlayHints ? undefined : f.inlayHints,
    semanticTokens: f.semanticTokens === DEFAULTS.semanticTokens ? undefined : f.semanticTokens,
    stickyScroll: f.stickyScroll === DEFAULTS.stickyScroll ? undefined : f.stickyScroll,
    breadcrumb: f.breadcrumb === DEFAULTS.breadcrumb ? undefined : f.breadcrumb,
    theme: f.theme === DEFAULTS.theme ? undefined : f.theme,
    iconPack: f.iconPack === DEFAULTS.iconPack ? undefined : f.iconPack,
    themeFollowsSystem: f.themeFollowsSystem ? true : undefined,
    themeLight: f.themeLight === DEFAULTS.themeLight ? undefined : f.themeLight,
    themeDark: f.themeDark === DEFAULTS.themeDark ? undefined : f.themeDark,
    sidebar: f.sidebar === DEFAULTS.sidebar ? undefined : f.sidebar,
    minimap: f.minimap === DEFAULTS.minimap ? undefined : f.minimap,
    autoSave: f.autoSave === DEFAULTS.autoSave ? undefined : f.autoSave,
    newPane: f.newPane === DEFAULTS.newPane ? undefined : f.newPane,
    paneGap: Number(f.paneGap) === DEFAULTS.paneGap ? undefined : Number(f.paneGap),
    workspaceLayouts: f.workspaceLayouts.every((l) => l === "editor") ? undefined : f.workspaceLayouts,
    gitHistory: f.gitHistory === DEFAULTS.gitHistory ? undefined : f.gitHistory,
    restoreFolder: f.restoreFolder === DEFAULTS.restoreFolder ? undefined : f.restoreFolder,
    // off is the default, and the default is no line
    inlineBlame: f.inlineBlame ? true : undefined,
    glass: f.glass ? true : undefined, // off is the default, and the default is no line
    glassOpacity: opacity === DEFAULTS.glassOpacity ? undefined : opacity,
    whichKey: f.whichKey === DEFAULTS.whichKey ? undefined : f.whichKey,
    markdownSkin: f.markdownSkin === DEFAULTS.markdownSkin ? undefined : f.markdownSkin,
    markdownReadingMode: f.markdownReadingMode === DEFAULTS.markdownReadingMode ? undefined : f.markdownReadingMode,
    markdownReadingTimeout: timeout === DEFAULTS.markdownReadingTimeout ? undefined : timeout,
    // [] is a choice (all source), so it stays; only the default set drops the line
    markdownHybrid:
      JSON.stringify(hybridList(f.markdownHybrid)) === JSON.stringify(hybridList(DEFAULTS.markdownHybrid))
        ? undefined
        : hybridList(f.markdownHybrid),
    vim: f.vim === DEFAULTS.vim ? undefined : f.vim,
    // the whole object, or none while all of it is the default
    ghost:
      f.ghostEnabled === g.enabled &&
      ghostDelay === g.delayMs &&
      f.ghostProvider === g.provider &&
      f.ghostEndpoint.trim() === g.endpoint &&
      f.ghostModel.trim() === g.model
        ? undefined
        : {
            enabled: f.ghostEnabled,
            delayMs: ghostDelay,
            provider: f.ghostProvider,
            endpoint: f.ghostEndpoint.trim(),
            model: f.ghostModel.trim(),
          },
    packageManager: f.packageManager === DEFAULTS.packageManager ? undefined : f.packageManager,
    // the whole line, or none while command and sign-in are the defaults
    agent:
      f.agentCommand === DEFAULTS.agent.command && f.agentAuth === authLabel(DEFAULTS.agent.auth)
        ? undefined
        : {
            command: f.agentCommand,
            ...(f.agentAuth !== authLabel(DEFAULTS.agent.auth) && { auth: AGENT_AUTH[AUTH_LABELS.indexOf(f.agentAuth)] }),
          },
  };
}

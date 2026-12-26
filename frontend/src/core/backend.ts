// The only place that imports generated bindings or the Wails runtime (02-architecture, principle 2).
import type { UIPlugin } from "./uiPlugins";
import { Application, Browser, Call, Clipboard, Events, Stream, System, Window } from "@wailsio/runtime";
import {
  ConfigService,
  GhostService,
  PingService,
  UpdateService,
  WorkspaceService,
} from "../../bindings/github.com/Mirac61/ayaz/app";
import type { PackIconFile } from "../theme/iconPacks";
import { hasNativeBridge, isRemoteMode, remoteControlURL } from "./nativeBridge";
import { ReconnectManager } from "./reconnect";
import { mediaPicture } from "./media";
import { fsUploadUrl, upload, type Bytes } from "./upload";
import type { PackThemeFile } from "../theme/themes";
import type {
  CatalogPack,
  HeadFile,
  Info,
  InstalledLanguage,
  Match,
  OpenEvent,
  PackCatalog,
  PackFile,
  Swap,
  UpdateInfo,
  Version,
} from "../../bindings/github.com/Mirac61/ayaz/app";
import type {
  Blame,
  CommitFile,
  FileStatus,
  LogCommit,
  StashEntry,
  Summary,
} from "../../bindings/github.com/Mirac61/ayaz/internal/git";
import type { Entry, Preview, TextFile } from "../../bindings/github.com/Mirac61/ayaz/internal/workspace";
import type { Match as FileMatch } from "../../bindings/github.com/Mirac61/ayaz/internal/index";
import type { Loc } from "./quickfix";

export type {
  Blame,
  CatalogPack,
  CommitFile,
  Entry,
  FileMatch,
  FileStatus,
  HeadFile,
  Info,
  InstalledLanguage,
  LogCommit,
  Match,
  OpenEvent,
  PackCatalog,
  PackFile,
  Preview,
  StashEntry,
  Summary,
  Swap,
  TextFile,
  UpdateInfo,
  Version,
};

// A batch of changes on disk. Paths are workspace-relative, files or folders; rescan: events were lost, check everything.
// A file in the config folder the app watches.
export type ConfigFile = "settings.json" | "keymap.json" | "snippets.json" | "languages" | "plugins" | "ui" | "themes" | "icons";

export interface BranchInfo {
  name: string;
  remote: boolean;
  merged: boolean;
}

export interface FsChange {
  paths: string[] | null;
  rescan: boolean;
}

// A ghost suggestion from an OpenAI-compatible endpoint: the text to show, and at most one notice per session
// (the reason the provider first failed).
export interface GhostReply {
  text: string;
  notice?: string;
}

// What the editor sends for a suggestion: the text around the cursor and the endpoint and model to ask.
export interface GhostRequest {
  prefix: string;
  suffix: string;
  endpoint: string;
  model: string;
}

// index.json as this module hands it out: every kind always a list, so the caller never checks for null.
export interface PackCatalogView {
  version: number;
  themes: CatalogPack[];
  icons: CatalogPack[];
  languages: CatalogPack[];
  plugins: CatalogPack[];
}

// What the confirmation of a language pack shows; sha256 names the file that would be installed.
export interface LanguagePreview {
  id: string;
  name: string;
  version: string;
  sha256: string;
  commands: { label: string; command: string }[];
}

// One download step of a pack install: bytes written of the catalogue's size (0 while the size is unknown).
export interface PackProgress {
  kind: string;
  id: string;
  written: number;
  total: number;
}

// A language server's state, only "missing" so far: its command isn't in PATH.
export interface LspStatus {
  ws: string;
  lang: string;
  state: string;
  command: string;
}

export interface Backend {
  ping(): Promise<string>;
  matches(n: number): Promise<Match[]>;
  report(line: string): Promise<void>;
  spikeMode(): Promise<string>;
  stream(name: string): WebSocket;
  ready(): void;
  quit(): Promise<void>;
  initialWorkspace(): Promise<Info | null>;
  openFolderDialog(): Promise<Info | null>;
  openFolder(root: string): Promise<Info | null>;
  openScratch(): Promise<Info | null>; // the notes folder next to settings.json
  folderSummary(root: string): Promise<Summary>; // branch and changes of a folder that is not open
  recentRemoteFolders?(): Promise<{ host: string; root: string; name: string; at: number }[]>;
  forgetRemoteFolder?(host: string, root: string): Promise<void>;
  openRemoteFolder?(host: string, root: string): Promise<void>;
  homeDir?(): Promise<string>;
  subDirs?(dir: string): Promise<string[]>;
  clone(repoURL: string): Promise<Info | null>;
  closeWorkspace(ws: string): Promise<void>; // watcher, index, shells, servers (ADR-0014)
  // SVG from the installed plantuml; rejects when it isn't there
  renderPlantUML(source: string): Promise<string>;
  // this window; a no-op in the server build. Remote and container windows ask the local app to close them.
  closeWindow(): Promise<void>;
  // the window's native backdrop follows the theme; null follows the system; a no-op in the server build
  setAppearance(light: boolean | null): Promise<void>;
  // the window title (folder and file); a no-op in the server build
  setTitle(title: string): Promise<void>;
  newWindow(): Promise<void>;
  // The user asked to close this window; the frontend decides (unsaved buffers) and calls closeWindow.
  onCloseRequest(ws: string, fn: () => void): () => void;
  // `ayaz file:line` from a terminal: the file this window was started for (once), and files sent to a running window.
  // The shown file's close answers a waiting call (`--wait`) through waitDone(event.wait).
  takeOpen(): Promise<OpenEvent | null>;
  onOpen(ws: string, fn: (e: OpenEvent) => void): () => void;
  waitDone(id: number): Promise<void>;
  files(ws: string): Files;
  keymap(): Promise<string>; // the user's keymap.json, "" if none
  settings(): Promise<string>; // the user's settings.json, "" if none
  snippets(): Promise<string>; // the user's snippets.json, "" if none
  themePacks(): Promise<PackThemeFile[]>; // the theme folders under <config>/themes
  removeThemePack(id: string): Promise<void>; // deletes one pack folder; a missing one is fine
  iconPacks(): Promise<PackIconFile[]>; // the icon folders under <config>/icons
  removeIconPack(id: string): Promise<void>; // deletes one pack folder; a missing one is fine
  // The ayaz-packs catalogue, every kind. Offline it throws: the caller shows the error and its retry.
  packCatalog(): Promise<PackCatalogView>;
  // Downloads one catalogue pack, checks its sha256 and writes it into <config>/<kind>/<id>.
  installPack(kind: "themes" | "icons", id: string): Promise<void>;
  // Plugins install only the confirmed file: the sha256 from the confirmation must still name the catalogue's file.
  installPlugin(id: string, sha256: string): Promise<void>;
  pluginReadme(id: string): Promise<string>;
  // Language packs carry shell commands: preview returns them all, install writes exactly the previewed file.
  installedLanguages(): Promise<InstalledLanguage[]>;
  previewLanguagePack(id: string): Promise<LanguagePreview>;
  installLanguagePack(id: string, sha256: string): Promise<void>;
  removeLanguagePack(id: string): Promise<void>;
  // While a pack installs: bytes written of the catalogue's size. Returns the unsubscribe function.
  onPackProgress(fn: (p: PackProgress) => void): () => void;
  themeBackground(id: string): Promise<string>; // the picture of one theme as a URL (a data URL without /media/), "" if none
  chooseThemeBackground(id: string): Promise<boolean>; // false: the dialog was cancelled
  removeThemeBackground(id: string): Promise<void>;
  saveSettings(was: string, text: string): Promise<void>; // replaces settings.json if it still reads as `was`
  plugins(): Promise<string[]>; // the WebAssembly plugins under <config>/plugins
  // Hands text to one plugin; replace says whether its answer takes the text's place or is a message.
  runPlugin(name: string, text: string): Promise<{ text: string; replace: boolean }>;
  pluginSums(): Promise<Record<string, string | undefined>>; // sha256 of every installed plugin
  // The commands each plugin offers; runPluginIn also lets it read the folder, once allowPluginRead said so.
  pluginManifests(): Promise<Record<string, { commands: { id: string; title: string }[] | null } | undefined>>;
  runPluginIn(
    ws: string,
    name: string,
    command: string,
    text: string,
  ): Promise<{ text: string; replace: boolean; needsRead: boolean; sum: string }>;
  allowPluginRead(ws: string, sum: string): Promise<void>;
  removePlugin(name: string): Promise<void>;
  containerConfigs(ws: string): Promise<string[]>;
  containerInspect(ws: string, config: string): Promise<{ hash: string; lines: string[]; trusted: boolean }>;
  containerOpen(ws: string, config: string, hash: string, rebuild: boolean): Promise<string[]>; // returns warnings
  containerCancel(): Promise<void>;
  onContainerOutput(fn: (line: string) => void): () => void; // the build's output, line by line
  uiPlugins(): Promise<UIPlugin[]>;
  allowUIPlugin(id: string, hash: string): Promise<void>; // hash "" takes the consent back
  uiCatalog(): Promise<{ id: string; name: string; version: string; author: string }[]>;
  installUIPlugin(id: string): Promise<void>;
  removeUIPlugin(id: string): Promise<void>;
  reloadPlugins(): Promise<void>; // every window reads the plugin folder again
  hasTool(name: string): Promise<boolean>; // a program (go, npm) is on the developer PATH
  configFolder(): Promise<string>; // where settings.json and keymap.json live; creates an empty settings.json
  docsFolder(files: Record<string, string>): Promise<string>;
  syncFolder(): Promise<string>; // where the settings files are synced through, "" for this computer only
  setSyncFolder(path: string): Promise<void>;
  // A file the user dropped into the agent's question: written under <config>/attachments, its absolute path returned.
  attachment(name: string, data: Bytes): Promise<string>; // a string is base64 text, a Blob or bytes go as a binary upload
  // A dropped image by absolute path, base64: the panel shows it and sends it as an image block.
  readBase64(path: string): Promise<string>; // writes the docs (name → Markdown) to <config>/docs
  // the config folder as a workspace no window owns, for the Settings tab
  configWorkspace(): Promise<Info>;
  background(): Promise<string>; // the start page's own picture as a URL (a data URL without /media/), "" without one
  chooseBackground(): Promise<boolean>; // false: the dialog was cancelled
  removeBackground(): Promise<void>;
  // The agent's API key lives in the system keychain, or a file of its own; it can be set, asked for and removed, never read here.
  agentKeySet(key: string): Promise<void>;
  agentKeyHas(): Promise<boolean>;
  agentKeyClear(): Promise<void>;
  agentKeyPlace(): Promise<"keychain" | "file">; // where it is kept: the system keychain, or a file only the user can read
  // The ghost provider's key: it lives in the keychain, bound to the endpoint's origin, and the request goes out
  // from Go, so the key never reaches the webview.
  ghostSuggest(req: GhostRequest): Promise<GhostReply>;
  ghostCancel(): Promise<void>;
  ghostKeySet(endpoint: string, key: string): Promise<void>;
  ghostKeyHas(endpoint: string): Promise<boolean>;
  ghostKeyClear(): Promise<void>;
  // Fuzzy-ranks a short list (recent files, buffers, commands) with the Go matcher.
  rank(items: string[], query: string, limit: number): Promise<FileMatch[]>;
  // Calls fn for changes on disk in workspace ws, also our own saves. Returns the unsubscribe function.
  onFsChanged(ws: string, fn: (c: FsChange) => void): () => void;
  // Finder or Dock files dropped on the file tree were copied into ws: the new workspace paths and what failed.
  onDropped(ws: string, fn: (d: { id: number; paths: string[] | null; errors: string[] | null }) => void): () => void;
  // Files dropped on the agent panel, by absolute path: they ride as links, nothing is copied. Events reach every
  // window, so only the panel of this workspace takes them.
  onAgentDropped(ws: string, fn: (paths: string[]) => void): () => void;
  // Pictures dropped on a Markdown editor, by absolute path: they are copied next to the file and linked.
  onMarkdownDropped(ws: string, fn: (paths: string[]) => void): () => void;
  // While a big drop (16 MB and up) is copied: bytes done of total for one dropped item, a few times a second.
  // `id` is the drop, the same one onDropped reports at its end.
  onDropProgress(ws: string, fn: (p: { id: number; name: string; done: number; total: number }) => void): () => void;
  onLspStatus(ws: string, fn: (s: LspStatus) => void): () => void;
  // HEAD, the index or the reflog of ws's repository moved (commit, checkout, stage); Go polls every second.
  onGitChanged(ws: string, fn: () => void): () => void;
  onConfigChanged(fn: (file: ConfigFile) => void): () => void; // saved in the config folder
  openURL(url: string): Promise<void>; // in the system browser
  copy(text: string): Promise<void>; // to the system clipboard
  zoom(level: number): Promise<void>; // this window's page zoom, 1 = 100 %; fails in the server build
  platform(): Promise<string>; // OS and Linux distro, e.g. "darwin", "windows", "linux-arch", "linux-debian"
  minimiseWindow(): Promise<void>;
  toggleMaximiseWindow(): Promise<void>;
  isMaximisedWindow(): Promise<boolean>;
  requestCloseWindow(): Promise<void>;
  onWindowMaximised(fn: (maximised: boolean) => void): () => void;
  checkUpdate(): Promise<UpdateInfo | null>;
  downloadAndInstallUpdate(): Promise<void>;
  restartApp(): Promise<void>;
  currentVersion(): Promise<string>;
  onUpdateAvailable(fn: (info: UpdateInfo) => void): () => void;
  onUpdateProgress(fn: (progress: { written: number; total: number; percent: number }) => void): () => void;
  onUpdateReady(fn: () => void): () => void;
  onUpdateError(fn: (err: string) => void): () => void;
}

// A running project search; cancel() stops it (closes the stream). done resolves with an error text, or null.
export interface Grep {
  done: Promise<string | null>;
  cancel(): void;
}

// File access bound to one workspace; paths are workspace-relative with "/".
export interface Files {
  list(dir: string): Promise<Entry[]>;
  readText(path: string): Promise<TextFile>;
  // Runs a command in the folder's root through the login shell and resolves once it ended.
  runCommand(command: string): Promise<{ code: number; output: string; timedOut: boolean }>;
  preview(path: string, maxBytes: number): Promise<Preview>; // the start of a text file; rejects for binary ones
  // Live Preview runs the project's Vite config, so it starts only after previewTrust (app/preview.go).
  previewTrusted(path: string): Promise<boolean>;
  previewTrust(path: string): Promise<void>;
  // the URL of the page that renders the component
  previewStart(path: string): Promise<string>;
  // Resolves to the new mtime. Rejects with "file changed on disk" if the file moved past expectedMtime.
  writeText(path: string, content: string, expectedMtime: number): Promise<number>;
  // Fuzzy file search, best first; positions index into the path's code points. ignored: include Git-ignored files.
  find(query: string, limit: number, ignored: boolean): Promise<FileMatch[]>;
  // Project search over the same files as find (ADR-0016); hits arrive in batches.
  grep(
    query: string,
    opts: { regex: boolean; ignored: boolean; dir?: string; globs?: string[] },
    onHits: (hits: Loc[]) => void,
  ): Grep;
  create(path: string, dir: boolean): Promise<void>; // missing parent folders too; rejects if path exists
  writeNew(path: string, data: Bytes): Promise<void>; // a new binary file (pasted image; a string is base64); rejects if path exists
  rename(from: string, to: string): Promise<void>; // rejects if `to` exists
  duplicate(from: string, to: string): Promise<void>; // copies a file (`copy` is the clipboard); rejects if `to` exists
  trash(path: string): Promise<void>; // to the system trash
  reveal(path: string): Promise<void>; // in Finder / the file manager
  gitBranch(): Promise<string>; // "" outside a repository, a short SHA when detached
  gitHead(path: string): Promise<HeadFile>; // the file at HEAD; tracked=false for new files
  gitStage(path: string, n: number): Promise<HeadFile>; // merge stage 1 base, 2 ours, 3 theirs; tracked=false when missing
  gitIndex(path: string): Promise<HeadFile>; // the file as staged; tracked=false when it isn't in the index
  // Stages one hunk ("@@ -a,b +c,d @@" with its lines, no context) of the file, or with reverse takes it out of the index.
  gitApplyHunk(path: string, hunk: string, reverse: boolean): Promise<void>;
  // Who last changed line (1-based): text is the buffer's when it has unsaved changes, else "". null: nothing to show.
  gitBlame(path: string, line: number, text: string): Promise<Blame | null>;
  gitStatus(): Promise<Record<string, string>>; // changed, untracked and ignored paths: M A ? ! U (empty outside a repo)
  gitDetailedStatus(): Promise<FileStatus[]>; // all changed/staged/untracked files
  gitStageFile(path: string): Promise<void>;
  gitUnstageFile(path: string): Promise<void>;
  gitDiscardFile(path: string): Promise<void>;
  gitStageAll(): Promise<void>;
  gitUnstageAll(): Promise<void>;
  gitCommit(msg: string): Promise<void>;
  gitStashes(): Promise<StashEntry[]>; // newest first
  gitStashPush(msg: string): Promise<void>; // all changes, new files too
  gitStashPop(hash: string): Promise<void>;
  gitStashApply(hash: string): Promise<void>;
  gitStashDrop(hash: string): Promise<void>;
  gitPush(): Promise<void>;
  gitBrowseURL(path: string, line: number, permalink: boolean): Promise<string>; // the file line on origin's web view
  gitPull(): Promise<void>;
  gitFetch(): Promise<void>;
  // The branch and how many commits it is ahead of and behind its upstream; Changed stays empty.
  gitUpstream?(): Promise<Summary>;
  gitRebase(): Promise<void>;
  // Commits newest first, parents included; all=false: HEAD and its upstream. limit 0 = 100.
  gitLog(all?: boolean, limit?: number): Promise<LogCommit[]>;
  gitFileLog(path: string, limit?: number): Promise<LogCommit[]>; // commits touching path, renames followed
  // commits that changed the lines from..to (1-based) of the committed file
  gitLineLog(path: string, from: number, to: number): Promise<LogCommit[]>;
  gitCommitURL(rev: string): Promise<string>;
  gitCommitFiles(rev: string): Promise<CommitFile[]>; // rev: a hash, optionally ^ or ~N
  // A tree object of the working tree as it is now ("" outside a repository), the files that differ from one, and a file put back.
  gitSnapshot(): Promise<string>;
  gitChangedSince(snap: string): Promise<{ path: string; status: string }[]>;
  gitRestoreFile(snap: string, path: string): Promise<void>;
  gitFileAt(path: string, rev: string): Promise<HeadFile>; // tracked=false when the file did not exist at rev
  gitBranches(): Promise<string[]>; // local branches, latest commit first, then remote-only ones as origin/x
  gitBranchList?(): Promise<BranchInfo[]>; // branches with remote and merged flags for the picker filters
  gitCheckout(branch: string): Promise<void>;
  gitCreateBranch(name: string): Promise<void>; // at HEAD, and switches to it
  gitDeleteBranch?(branch: string): Promise<void>; // safely deletes a merged local branch
  // Hot exit: unsaved text kept in the user cache, outside the project.
  swapWrite(path: string, text: string): Promise<void>;
  swapRemove(path: string): Promise<void>; // the swap this workspace wrote
  swapDiscard(path: string, text: string): Promise<void>; // the swaps of path holding text
  swaps(): Promise<Swap[]>; // what a previous run of this folder left unsaved
  history(path: string): Promise<Version[]>; // texts earlier saves replaced, newest first
  historyText(path: string, time: number): Promise<string>;
  // Runs the configured external formatter (stdin -> stdout) in the workspace root; resolved from settings.json on Go side.
  format?(path: string, content: string): Promise<string>;
}

// Wails switches the server build's streams to WebSockets only in a prelude of its own /wails/runtime.js, which the
// bundled runtime never loads. Without it streams poll, and Go notices a closed tab only after Wails' 10-minute grace:
// its agent (one Claude CLI with its MCP servers), terminals and language servers ran on until then.
export const reconnectManager = new ReconnectManager({
  ping: () => PingService.Ping(),
  onRetry: () => {
    const ctrl = remoteControlURL();
    if (ctrl) {
      return fetch(ctrl, { method: "POST" }).catch(() => {});
    }
    return undefined;
  },
});

function assertWritable(): void {
  if (reconnectManager.isWriteLocked()) {
    throw new Error("Write locked while reconnecting");
  }
}

function openStream(name: string): WebSocket {
  if (hasNativeBridge(window)) {
    // WailsSocket implements the WebSocket subset we use.
    return Stream(name) as WebSocket;
  }
  const p = location.protocol === "https:" ? "wss:" : "ws:";
  const sock = new WebSocket(`${p}//${location.host}/wails/stream/ws?name=${encodeURIComponent(name)}`);
  sock.binaryType = "arraybuffer";
  let localClosed = false;
  const origClose = sock.close.bind(sock);
  sock.close = (...args) => {
    localClosed = true;
    return origClose(...args);
  };
  sock.addEventListener("close", (ev) => {
    if (!localClosed && !ev.wasClean && ev.code !== 1000 && ev.code !== 1001) {
      reconnectManager.notifyDisconnect();
    }
  });
  return sock;
}

export const backend: Backend = {
  ping: () => PingService.Ping(),
  matches: async (n) => (await PingService.Matches(n)) ?? [], // Go nil slice arrives as null
  report: (line) => PingService.Report(line),
  spikeMode: () => PingService.SpikeMode(),
  stream: openStream,
  ready: () => void Events.Emit("app:ready"),
  quit: () => Application.Quit(),
  initialWorkspace: () => WorkspaceService.Initial(),
  openFolderDialog: () => (isRemoteMode() ? Promise.resolve(null) : WorkspaceService.OpenDialog()),
  openFolder: (root) => WorkspaceService.Open(root),
  openScratch: () => WorkspaceService.Scratch(),
  folderSummary: (root) => WorkspaceService.FolderSummary(root),
  recentRemoteFolders: async () =>
    ((await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.RecentRemoteFolders")) as
      { host: string; root: string; name: string; at: number }[] | null) ?? [],
  forgetRemoteFolder: (host, root) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.ForgetRemoteFolder", host, root),
  openRemoteFolder: (host, root) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.OpenRemoteFolder", host, root),
  homeDir: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.HomeDir") as Promise<string>,
  subDirs: async (dir) =>
    ((await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.SubDirs", dir)) as string[] | null) ?? [],
  clone: (repoURL) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.Clone", repoURL),
  closeWorkspace: (ws) => WorkspaceService.Close(ws),
  renderPlantUML: (source) => WorkspaceService.RenderPlantUML(source),
  closeWindow: async () => (isRemoteMode() ? System.invoke("ayaz:close-window") : await WorkspaceService.CloseWindow()),
  setAppearance: (light) => WorkspaceService.SetAppearance(light),
  setTitle: (title) => WorkspaceService.SetTitle(title),
  newWindow: () => WorkspaceService.NewWindow(),
  takeOpen: () => WorkspaceService.TakeOpen(),
  onOpen: (ws, fn) =>
    Events.On("app:open", (e: { data: OpenEvent }) => {
      if (e.data.ws === ws) {
        fn(e.data);
      }
    }),
  waitDone: (id) => WorkspaceService.WaitDone(id),
  onCloseRequest: (ws, fn) => {
    // the local app of a remote window reaches the page with a DOM event, not through the remote server
    if (isRemoteMode()) {
      window.addEventListener("ayaz:close-request", fn);
      return () => window.removeEventListener("ayaz:close-request", fn);
    }
    return Events.On("app:close-request", (e: { data: string }) => {
      if (e.data === ws) {
        fn();
      }
    });
  },
  keymap: () => ConfigService.Keymap(),
  settings: () => ConfigService.Settings(),
  snippets: () => ConfigService.Snippets(),
  themePacks: async () => (await ConfigService.ThemePacks()) ?? [],
  removeThemePack: (id) => ConfigService.RemoveThemePack(id),
  plugins: async () => (await ConfigService.Plugins()) ?? [],
  pluginSums: async () => (await ConfigService.PluginSums()) ?? {},
  runPlugin: (name, text) => ConfigService.RunPlugin(name, text),
  pluginManifests: async () => (await ConfigService.PluginManifests()) ?? {},
  runPluginIn: (ws, name, command, text) => WorkspaceService.RunPlugin(ws, name, command, text),
  allowPluginRead: (ws, sum) => WorkspaceService.AllowPluginRead(ws, sum),
  removePlugin: (name) => ConfigService.RemovePlugin(name),
  containerConfigs: async (ws) => (await WorkspaceService.ContainerConfigs(ws)) ?? [],
  containerInspect: async (ws, config) => {
    const plan = await WorkspaceService.ContainerInspect(ws, config);
    return { ...plan, lines: plan.lines ?? [] };
  },
  containerOpen: async (ws, config, hash, rebuild) => (await WorkspaceService.ContainerOpen(ws, config, hash, rebuild)) ?? [],
  containerCancel: () => WorkspaceService.ContainerCancel(),
  onContainerOutput: (fn) => Events.On("container:output", (e: { data: string }) => fn(e.data)),
  uiPlugins: async () => (await ConfigService.UIPlugins()) ?? [],
  allowUIPlugin: (id, hash) => ConfigService.AllowUIPlugin(id, hash),
  uiCatalog: async () => (await ConfigService.UICatalog()) ?? [],
  installUIPlugin: (id) => ConfigService.InstallUIPlugin(id),
  removeUIPlugin: (id) => ConfigService.RemoveUIPlugin(id),
  reloadPlugins: () => ConfigService.ReloadPlugins(),
  iconPacks: async () => (await ConfigService.IconPacks()) ?? [],
  removeIconPack: (id) => ConfigService.RemoveIconPack(id),
  packCatalog: async () => {
    const catalog = await ConfigService.PackCatalog();
    return {
      version: catalog.version,
      themes: catalog.themes ?? [],
      icons: catalog.icons ?? [],
      languages: catalog.languages ?? [],
      plugins: catalog.plugins ?? [],
    };
  },
  installPack: (kind, id) => ConfigService.InstallPack(kind, id),
  installPlugin: (id, sha256) => ConfigService.InstallPlugin(id, sha256),
  pluginReadme: (id) => ConfigService.PluginReadme(id),
  installedLanguages: async () => (await ConfigService.InstalledLanguages()) ?? [],
  previewLanguagePack: async (id) => {
    const p = await ConfigService.PreviewLanguagePack(id);
    return { ...p, commands: p.commands ?? [] };
  },
  installLanguagePack: (id, sha256) => ConfigService.InstallLanguagePack(id, sha256),
  removeLanguagePack: (id) => ConfigService.RemoveLanguagePack(id),
  onPackProgress: (fn) =>
    Events.On("ayaz:packs:progress", (e: { data: PackProgress }) => {
      if (e?.data) {
        fn(e.data);
      }
    }),
  themeBackground: (id) =>
    mediaPicture(`/media/theme-background?id=${encodeURIComponent(id)}`, () => ConfigService.ThemeBackground(id)),
  chooseThemeBackground: (id) => ConfigService.ChooseThemeBackground(id),
  removeThemeBackground: (id) => ConfigService.RemoveThemeBackground(id),
  saveSettings: (was, text) => ConfigService.SaveSettings(was, text),
  hasTool: (name) => ConfigService.HasTool(name),
  configFolder: () => ConfigService.Folder(),
  docsFolder: (files) => ConfigService.DocsFolder(files),
  syncFolder: () => ConfigService.SyncFolder(),
  setSyncFolder: (path) => ConfigService.SetSyncFolder(path),
  // a file dropped into the agent's question: kept under <config>/attachments, its absolute path returned
  attachment: async (name, data) => {
    if (typeof data === "string") {
      return ConfigService.Attachment(name, data);
    }
    return ((await (await upload(`/upload/attachment?name=${encodeURIComponent(name)}`, data)).json()) as { path: string }).path;
  },
  // a dropped image, read as base64 so the panel can show it and send it as an image block
  readBase64: (path) => ConfigService.ReadBase64(path),
  configWorkspace: () => WorkspaceService.Config().then((i) => i!),
  background: () => mediaPicture("/media/background", () => ConfigService.Background()),
  chooseBackground: () => ConfigService.ChooseBackground(),
  removeBackground: () => ConfigService.RemoveBackground(),
  agentKeySet: (key) => ConfigService.AgentKeySet(key),
  agentKeyHas: () => ConfigService.AgentKeyHas(),
  agentKeyClear: () => ConfigService.AgentKeyClear(),
  agentKeyPlace: async () => ((await ConfigService.AgentKeyPlace()) === "keychain" ? "keychain" : "file"),
  ghostSuggest: (req) => GhostService.Suggest(req),
  ghostCancel: () => GhostService.Cancel(),
  ghostKeySet: (endpoint, key) => GhostService.GhostKeySet(endpoint, key),
  ghostKeyHas: (endpoint) => GhostService.GhostKeyHas(endpoint),
  ghostKeyClear: () => GhostService.GhostKeyClear(),
  rank: async (items, q, limit) => (await WorkspaceService.Rank(items, q, limit)) ?? [],
  openURL: (url) => Browser.OpenURL(url),
  copy: (text) => Clipboard.SetText(text),
  zoom: (level) => Window.SetZoom(level),
  platform: () => WorkspaceService.Platform(),
  minimiseWindow: () => (isRemoteMode() ? Promise.resolve() : Window.Minimise()),
  toggleMaximiseWindow: () => (isRemoteMode() ? Promise.resolve() : Window.ToggleMaximise()),
  isMaximisedWindow: () => (isRemoteMode() ? Promise.resolve(false) : Window.IsMaximised()),
  requestCloseWindow: async () => {
    if (isRemoteMode()) {
      System.invoke("ayaz:close-window");
      return;
    }
    await Window.Close();
  },
  onWindowMaximised: (fn) => {
    if (isRemoteMode()) {
      return () => {};
    }
    const offMax = Events.On("common:WindowMaximise", () => fn(true));
    const offUnmax = Events.On("common:WindowUnMaximise", () => fn(false));
    const offRestore = Events.On("common:WindowRestore", () => fn(false));
    return () => {
      offMax();
      offUnmax();
      offRestore();
    };
  },
  checkUpdate: async () => (await UpdateService.Check()) ?? null,
  downloadAndInstallUpdate: () => UpdateService.DownloadAndInstall(),
  restartApp: () => UpdateService.Restart(),
  currentVersion: () => UpdateService.CurrentVersion(),
  onUpdateAvailable: (fn) => Events.On("ayaz:updater:available", (e: { data: UpdateInfo }) => fn(e.data)),
  onUpdateProgress: (fn) =>
    Events.On(
      "wails:updater:download-progress",
      (e: { data?: { bytesWritten?: number; bytesTotal?: number; Written?: number; Total?: number } }) => {
        const d = e?.data || {};
        const written = d.bytesWritten ?? d.Written ?? 0;
        const total = d.bytesTotal ?? d.Total ?? 0;
        const percent = total > 0 ? Math.round((written / total) * 100) : 0;
        fn({ written, total, percent });
      },
    ),
  onUpdateReady: (fn) => Events.On("wails:updater:update-ready", () => fn()),
  onUpdateError: (fn) =>
    Events.On("wails:updater:error", (e: { data?: { message?: string; Error?: string } | string }) => {
      const msg = typeof e?.data === "string" ? e.data : e?.data?.message || e?.data?.Error || "Update error";
      fn(msg);
    }),
  onFsChanged: (ws, fn) =>
    Events.On("fs:changed", (e: { data: FsChange & { ws: string } }) => {
      if (e.data.ws === ws) {
        fn(e.data);
      }
    }),
  onDropped: (ws, fn) =>
    Events.On("app:dropped", (e: { data: { ws: string; id: number; paths: string[] | null; errors: string[] | null } }) => {
      if (e.data.ws === ws) {
        fn(e.data);
      }
    }),
  // Files dropped on the agent panel: absolute paths, sent to the agent as links (no copy).
  onAgentDropped: (ws, fn) =>
    Events.On("agent:dropped", (e: { data: { ws: string; paths: string[] | null } }) => {
      if (e.data.ws === ws) {
        fn(e.data.paths ?? []);
      }
    }),
  onMarkdownDropped: (ws, fn) =>
    Events.On("md:dropped", (e: { data: { ws: string; paths: string[] | null } }) => {
      if (e.data.ws === ws) {
        fn(e.data.paths ?? []);
      }
    }),
  onDropProgress: (ws, fn) =>
    Events.On("app:drop-progress", (e: { data: { ws: string; id: number; name: string; done: number; total: number } }) => {
      if (e.data.ws === ws) {
        fn(e.data);
      }
    }),
  onLspStatus: (ws, fn) =>
    Events.On("lsp:status", (e: { data: LspStatus }) => {
      if (e.data.ws === ws) {
        fn(e.data);
      }
    }),
  onGitChanged: (ws, fn) =>
    Events.On("git:changed", (e: { data: { ws: string } }) => {
      if (e.data.ws === ws) {
        fn();
      }
    }),
  onConfigChanged: (fn) => Events.On("config:changed", (e: { data: { file: ConfigFile } }) => fn(e.data.file)),
  files: (ws) => ({
    list: async (dir) => (await WorkspaceService.List(ws, dir)) ?? [],
    readText: (path) => WorkspaceService.ReadText(ws, path),
    runCommand: (command) => WorkspaceService.RunCommand(ws, command),
    preview: (path, max) => WorkspaceService.Preview(ws, path, max),
    previewTrusted: (path) => WorkspaceService.PreviewTrusted(ws, path),
    previewTrust: (path) => WorkspaceService.PreviewTrust(ws, path),
    previewStart: (path) => WorkspaceService.PreviewStart(ws, path),
    writeText: (path, content, mtime) => {
      assertWritable();
      return WorkspaceService.WriteText(ws, path, content, mtime);
    },
    find: async (q, limit, ignored) => (await WorkspaceService.Find(ws, q, limit, ignored)) ?? [],
    create: (path, dir) => {
      assertWritable();
      return WorkspaceService.Create(ws, path, dir);
    },
    writeNew: async (path, data) => {
      assertWritable();
      if (typeof data === "string") {
        return WorkspaceService.WriteNew(ws, path, data);
      }
      await upload(fsUploadUrl(ws, path), data);
    },
    rename: (from, to) => {
      assertWritable();
      return WorkspaceService.Rename(ws, from, to);
    },
    duplicate: (from, to) => {
      assertWritable();
      return WorkspaceService.Copy(ws, from, to);
    },
    trash: (path) => {
      assertWritable();
      return WorkspaceService.Trash(ws, path);
    },
    reveal: (path) => (isRemoteMode() ? Promise.resolve() : WorkspaceService.Reveal(ws, path)),
    gitBranch: () => WorkspaceService.GitBranch(ws),
    gitHead: (path) => WorkspaceService.GitHead(ws, path),
    gitIndex: (path) => WorkspaceService.GitIndex(ws, path),
    gitStage: (path, n) => WorkspaceService.GitStage(ws, path, n),
    gitApplyHunk: (path, hunk, reverse) => WorkspaceService.GitApplyHunk(ws, path, hunk, reverse),
    gitBlame: (path, line, text) => WorkspaceService.GitBlame(ws, path, text, line),
    gitStatus: async () => ((await WorkspaceService.GitStatus(ws)) ?? {}) as Record<string, string>,
    gitDetailedStatus: async () => ((await WorkspaceService.GitDetailedStatus(ws)) ?? []) as FileStatus[],
    gitStageFile: (path) => WorkspaceService.GitStageFile(ws, path),
    gitUnstageFile: (path) => WorkspaceService.GitUnstageFile(ws, path),
    gitDiscardFile: (path) => WorkspaceService.GitDiscardFile(ws, path),
    gitStageAll: () => WorkspaceService.GitStageAll(ws),
    gitUnstageAll: () => WorkspaceService.GitUnstageAll(ws),
    gitCommit: (msg) => WorkspaceService.GitCommit(ws, msg),
    gitStashes: async () => (await WorkspaceService.GitStashes(ws)) ?? [],
    gitStashPush: (msg) => WorkspaceService.GitStashPush(ws, msg),
    gitStashPop: (hash) => WorkspaceService.GitStashPop(ws, hash),
    gitStashApply: (hash) => WorkspaceService.GitStashApply(ws, hash),
    gitStashDrop: (hash) => WorkspaceService.GitStashDrop(ws, hash),
    gitPush: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitPush", ws),
    gitBrowseURL: (path, line, permalink) =>
      Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitBrowseURL", ws, path, line, permalink),
    gitPull: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitPull", ws),
    gitFetch: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitFetch", ws),
    gitUpstream: async () => (await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitUpstream", ws)) as Summary,
    gitRebase: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitRebase", ws),
    gitLog: async (all = false, limit = 0) => (await WorkspaceService.GitLog(ws, all, limit)) ?? [],
    gitFileLog: async (path, limit = 0) => (await WorkspaceService.GitFileLog(ws, path, limit)) ?? [],
    gitLineLog: async (path, from, to) => (await WorkspaceService.GitLineLog(ws, path, from, to, 0)) ?? [],
    gitCommitURL: (rev) => WorkspaceService.GitCommitURL(ws, rev),
    gitCommitFiles: async (rev) => (await WorkspaceService.GitCommitFiles(ws, rev)) ?? [],
    gitSnapshot: () => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitSnapshot", ws),
    gitChangedSince: async (snap) =>
      (await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitChangedSince", ws, snap)) ?? [],
    gitRestoreFile: (snap, path) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitRestoreFile", ws, snap, path),
    gitFileAt: (path, rev) => WorkspaceService.GitFileAt(ws, path, rev),
    gitBranches: async () => (await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitBranches", ws)) ?? [],
    gitBranchList: async () => (await Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitBranchList", ws)) ?? [],
    gitCreateBranch: (name) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitCreateBranch", ws, name),
    gitDeleteBranch: (branch) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitDeleteBranch", ws, branch),
    gitCheckout: (branch) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.GitCheckout", ws, branch),
    swapWrite: (path, text) => WorkspaceService.SwapWrite(ws, path, text),
    swapRemove: (path) => WorkspaceService.SwapRemove(ws, path),
    swapDiscard: (path, text) => WorkspaceService.SwapDiscard(ws, path, text),
    swaps: async () => (await WorkspaceService.Swaps(ws)) ?? [],
    history: async (path) => (await WorkspaceService.History(ws, path)) ?? [],
    historyText: (path, time) => WorkspaceService.HistoryText(ws, path, time),
    format: (path, content) => Call.ByName("github.com/Mirac61/ayaz/app.WorkspaceService.Format", ws, path, content),
    grep(query, opts, onHits) {
      const sock = openStream("search");
      const dec = new TextDecoder();
      let error: string | null = null;
      let cancelled = false;
      const done = new Promise<string | null>((resolve) => {
        sock.onopen = () => {
          // Cancelled while connecting: close now, so the console shows no "closed before the connection" error.
          if (cancelled) {
            sock.close();
          } else {
            sock.send(new TextEncoder().encode(JSON.stringify({ ws, query, ...opts })));
          }
        };
        sock.onmessage = (ev) => {
          const f = JSON.parse(typeof ev.data === "string" ? ev.data : dec.decode(ev.data as ArrayBuffer));
          if (f.error) {
            error = f.error;
          }
          if (f.hits) {
            onHits(f.hits);
          }
        };
        sock.onclose = () => resolve(error);
      });
      const cancel = () => {
        cancelled = true;
        if (sock.readyState !== WebSocket.CONNECTING) {
          sock.close();
        }
      };
      return { done, cancel };
    },
  }),
};

# 02 – Architecture

Updated 2026-12-13 · Based on [01-research.md](01-research.md)

## Principles

1. **Go services don't know about Wails.** Logic lives in `internal/*` as plain Go with plain tests. Only `app/` wires it to Wails. So `go test` runs without a WebView, and switching frameworks stays possible.
2. **The frontend imports the generated bindings in one place only** (`src/core/backend.ts`). Everything else gets an interface. So tests can use a fake backend, and Wails upgrades touch one file.
3. **Everything is a command.** Keys, Vim ex commands, the command palette and menus all call the same registry. Every feature is reachable and testable by keyboard.
4. **Everything in a pane is a provider.** Editor, terminal, PDF, image and Markdown preview share one interface.
5. **Imperative components stay out of React state.** CM6, xterm.js and pdf.js are mounted into a DOM element and manage themselves. React only renders the shell, so UI changes never re-render the editor or terminal.
6. **Validate at the trust boundary.** Go checks every path and workspace ID coming from the frontend.
7. **One workspace per window.** Everything tied to a folder (files, watcher, index, LSP, terminals) hangs off a workspace ID.

## Overview

![System overview: frontend, Wails runtime, Go backend, OS](diagrams/system-overview.svg)

## Folder layout

```
ayaz/
  main.go                 # build options, app.Run
  internal/
    workspace/            # root, path jail, read/write (atomic), listing, trash, registry (ID → workspace)
    fsserve/              # http.Handler for /fs/<ws>/<path>
    watch/                # fswatcher adapter, debounce, self-write filter
    index/                # file index + fuzzy matcher
    search/               # project search and replace
    pty/                  # terminal sessions: start shell, resize, batch output
    lsp/                  # server processes, Content-Length framing, restart
    dap/                  # debug adapter (Delve) process + framing
    git/                  # runs `git`: status, blame, hunks, stage, branch
    proc/                 # login-shell PATH lookup, platform process flags
    remote/               # SSH tunnel + remote server bootstrap (`ayaz remote`)
    devcontainer/         # Dev container CLI wrapper, consent hash, and `docker exec` tunnel (`ayaz container`, `ayaz proxy`)
    preview/              # component preview: preview.mjs runs the project's own Vite for one component; app/preview.go asks for trust first
    plugins/              # WebAssembly plugins (test version): text in, text out, no network; a manifest names commands and may ask to read the project (read-only, allowed per project and file hash); also installed from the pack catalogue
    uiplugins/            # UI plugins: manifest parsing, permission list, SHA256 checks and sandboxed asset loading (app/uiplugins.go, core/uiPlugins.ts)
  app/                    # Wails services, streams, event bridge, windows, settings/keymap/snippets (config.go + *.default.json)
  frontend/               # Bun + Vite + React + TS
    src/
      core/               # commands, keymap, backend.ts, viewer registry, buffers, quickfix, settings, tasks
      shell/              # layout, splits, tabs, tree, picker, palette, status line, debugger UI; Workbench and the editor chunks load when a folder opens
      editor/             # CM6 setup, vim/, Markdown live preview (mdlive), LSP transport, git gutter, test gutter (testgutter), ghost completion (ghost, off by default; copilot is its provider over its own LSP client, ghostFim asks an OpenAI-compatible endpoint through the Go service), platform.ts (start-chunk helper)
      lang/               # extension → language package + LSP server; ext.ts and userServers.ts stay import-free so settings can use them before CodeMirror loads
      terminal/           # terminal.ts: start-chunk facade; xterm.ts: xterm.js + PTY stream, loaded on first use
      viewers/            # pdf, image, html, browser, diagram (Mermaid, PlantUML), component (Live Preview), notebook
      agent/              # ACP client, thread, transport
      debug/              # DAP client and adapters
      theme/              # tokens (CSS variables, CM6, xterm)
      docs/               # in-app docs, opened as `docs://` tabs
      spikes/             # M0 measurements (latency, fps, PDF RAM)
      **/__tests__/       # each folder's Vitest tests (*.test.ts, *.browser.test.ts)
  examples/plugins/       # example plugins, also built by the tests of internal/plugins
  build/                  # per-platform packaging
  docs/
```

## Modules

### Go

| Module | Does | Depends on |
|---|---|---|
| `workspace` | Registry `ID → Workspace`. Per workspace: root, `Resolve(rel)` (jail), listing, read text (with mtime), atomic write (temp + fsync + rename), tear-down of everything that belongs to it | stdlib |
| `fsserve` | `GET/HEAD /fs/<ws>/<rel>` → `Resolve` → `http.ServeContent` | `workspace` |
| `app/media.go` | `GET/HEAD /media/background` and `/media/theme-background?id=` → the picture in `<config>` via `http.ServeContent` (max 20 MB) | config dir |
| `watch` | watch recursively, debounce, filter own writes, overflow → rescan | fswatcher |
| `index` | file list (ignore rules), updated from `watch`, `Query(q, limit)` | `watch` |
| `search` | literal/regex over index files, parallel, streamed, replace via `workspace` | `index`, `workspace` |
| `pty` | start a shell session (from settings, default `$SHELL -l`, cwd = root), I/O, resize, batch output, report exit | `creack/pty` |
| `lsp` | start/stop a server per (workspace, language), framing, restart with backoff, find servers via `PATH`/config | stdlib |
| `dap` | start a debug adapter, framing, stream, output events | stdlib |
| `acp` | start a coding agent (Agent Client Protocol) as a child process, one JSON message per line, stream, environment for its sign-in; the Claude adapter runs as `node <its script>` instead of under `npx` (saves an npm process of about 100 MB) | `proc` |
| `git` | status, blame, diff against HEAD, stage/reset hunks, branch (runs `git`) | stdlib |
| `proc` | find tools through the login shell's `PATH`, platform process flags | stdlib |
| `app` | Wails services, stream handlers, event names, windows, settings/keymap/snippets files | Wails + all of the above |

### Frontend

| Module | Does |
|---|---|
| `core/commands` | `register(id, handler, meta)`, `run(id, args)`, list for the palette |
| `core/keymap` | key → command ID, per context (`editor`, `terminal`, `pdf`, `image`, `tree`, `picker`) |
| `core/backend.ts` | the only import of bindings/runtime; knows its workspace ID and adds it to every call. Without a native bridge (`core/nativeBridge.ts`, the server build in a browser) streams open as WebSockets, so a closed tab ends its agent, terminals and servers at once |
| `core/viewers` | provider registry, picks a provider per file |
| `core/buffers` | buffer store (EditorState, path, mtime, dirty) |
| `core/gitGraph` | `layout(commits)`: lane per commit and line segments per row for the history graph (pure) |
| `core/quickfix` | one list for search hits, LSP references, later build errors; `:cn`/`:cp` |
| `core/tests`, `core/testResults` | test adapters (command per scope, parser of the runner's text) and the last result per file; `shell/commands/tests.ts` runs them as tasks (`<Space>rn/rf/ra/rt`) |
| `shell` | layout, splits, optional tab bar, virtualized tree, picker, palette; `Workbench` and the editor chunks load when a folder opens. `shell.css` only imports the ordered partials in `shell/styles/`; `ThemeGallery` and `DocsHub` stylesheets likewise import `shell/styles/themeGallery/` and `shell/styles/docsHub/` so the cascade order stays explicit. `AgentPanel.tsx` is split into markdown parsing (`agentMarkdown.ts`), rendering (`agentMarkdownView.tsx`, `agentCode.tsx`, `agentMessages.tsx`) and attachments (`agentAttachments.ts`); `ThemeGallery` keeps its preview samples in `themePreview.tsx`; `SettingsPage` keeps controls in `settingsControls.tsx` and the command list in `commandList.tsx`; `editors.ts` keeps pure model types/helpers in `editorModel.ts`; `Workbench.tsx` keeps its standalone tab-menu, swap and preview helpers in `workbenchParts.tsx` |
| `shell/status.ts`, `shell/Statusline.tsx` | the status line's store and its renderer: a cursor move re-renders the line, not the tree, the tabs and the panes around it; Copilot appears there only when missing, signed out or waiting for a device code (`shell/copilotItem.ts`, `shell/CopilotDialog.tsx`) |
| `shell/WindowControls.tsx` | custom minimize, maximize/restore, and close buttons rendered in `.titlebar` on frameless Windows and Linux windows (hidden on macOS and remote mode) |
| `shell/commands` | one module per feature area (`file`, `pane`, `term`, `git`, `view`, `sidebar`, `palette`, `task`, `folder`, `preview`, `agent`, `debug`, `lsp`, `find`, `harpoon`, `tests`, `quickfix`); each returns `Command[]` from a `Ctx` plus the Workbench state it needs. `commandCatalogue.ts` calls them with a stub, so Settings lists every command before a workbench exists |
| `shell/GitHistory` | History page of the Git tab: commit rows with the SVG lanes from `core/gitGraph`; loading, cursor and keys live in `GitChanges` |
| `editor` | CM6 per buffer, Vim, Markdown live preview (`mdlive`), git gutter, LSP client per language; `lsp.ts` keeps the protocol/editor glue and re-exports install hints and the platform table from `lspInstall.ts` |
| `lang` | table extension/filename → language package (lazy) + LSP server ID |
| `theme` | built-in themes and their specs (`ui`, `syntax`, `terminal`, `extends`; built-in data in `builtinThemes.ts`, logic in `themes.ts`) and the editor's glyphs (`icons.ts`); `installedThemes` merges the packs from `<config>/themes` into the same specs, `iconPacks.ts` (`parseIconPacks`, `installIconPacks`, `applyIconPack`, `useIconPack`) lays the icon packs from `<config>/icons` over the editor's glyphs, and `app/packs.go` reads and removes both kinds; `app/packcatalog.go` reads the ayaz-packs catalogue and installs a pack it has hashed |
| `terminal` | xterm.js provider, renderer choice, terminal normal mode. `terminal.ts` is in the start chunk and must not import xterm at run time; everything that does goes in `xterm.ts`, loaded with the first terminal |
| `viewers/*` | PDF (view, and edit one page with rotate and pen/highlighter; `pdfEdit.ts` writes that page back as a picture with pdf-lib — its text and links are lost, every other page stays untouched), image (zoom and pan by wheel or keys; `imageEdit.ts` rotates, flips and crops, and saves a PNG copy), HTML, browser, diagram (Mermaid, PlantUML; no save tool), notebook (`.ipynb`, interactive editor with CodeMirror 6 cells, markdown rendering, outline, variable inspector, ANSI outputs, nbformat v4 save, and lazy Python kernel execution via the `notebook` stream in `app/notebook.go`; nothing runs on open, the render toggle shows the JSON), component (Live Preview of a React or Vue component from `app/preview.go`; one pane under the code with its own tab bar, a quarter to three quarters high after the component's height, on a transparent background, it follows the component being edited in a trusted project and is left out of the saved session) |
| `debug` | DAP client, per-language adapters (Go, Python, lldb) and `launch.json` (`launchConfig.ts`, the last choice in `launchStore.ts`) |

## Provider interface

Goal: new pane content without touching the shell. Kept small on purpose.

```ts
// core/viewers.ts – draft, not production code
export interface FileRef {
  path: string        // workspace-relative, with "/"
  ext: string         // lowercase, no dot
  size: number
}

export interface ViewContext {
  backend: Backend    // adapter with workspace ID, never the bindings directly
  commands: Commands
  fileUrl(path: string): string   // -> "/fs/<ws>/<encoded>"
}

export interface ViewHandle {
  title(): string                  // for tab bar / buffer list
  focus(): void
  dispose(): void
  onExternalChange?(): void        // watcher reported a change
  isDirty?(): boolean
  save?(): Promise<void>
  getViewState?(): unknown         // scroll position / zoom / cursor
  setViewState?(s: unknown): void
  keymapContext: string            // "editor" | "terminal" | "pdf" | ...
}

export interface ViewProvider {
  id: string                       // "editor", "terminal", "pdf", "image", "md-preview"
  canOpen(f: FileRef): number      // 0 = no, higher = preferred
  mount(el: HTMLElement, f: FileRef | null, ctx: ViewContext): Promise<ViewHandle>
}
```

Why it looks like this:
- `canOpen` returns a priority, so Markdown opens in the editor (10) and `md-preview` can show the same file in a second pane (5).
- `FileRef | null`: the terminal has no file but is still pane content.
- `mount` takes a DOM element, so providers don't depend on React.
- `keymapContext` tells the keymap which bindings apply in the focused pane.

### Splits, buffers, tabs

- Same model as Vim: **buffers** (open files and terminals) exist independently of **panes**. A pane shows one buffer.
- Splits are a tree of horizontal/vertical divisions (`:split`, `:vsplit`, `Ctrl-w h/j/k/l`).
- The optional tab bar shows the buffers recently shown in a pane. It's only a view, not a separate model, so turning it on or off is a setting, not a rebuild.
- **Bottom panel** (like VS Code/Zed): a pane below the split tree, toggled with `Cmd+J` / `Ctrl+Shift+J`. It shows a buffer like any other pane, usually a terminal. A terminal can also open as a normal pane in the splits (`:terminal`). Same buffer model, two places to show it (Q23).
- **Comparisons** use virtual buffers with their own scheme instead of a second editor: `head://<path>` (the file at HEAD), `idx://<path>` (as staged), `stage://<n>/<path>` (merge stage 1 base, 2 ours, 3 theirs) and `rev://<rev>/<path>` (a file at a commit, `<rev>^` for its first parent). They are read-only, never dirty and read again after a stage or commit. A side and its file are a pair (`isDiffPair`); `lineMap` turns the chunks of `@codemirror/merge` into a line-to-line map that marks the changed lines and scrolls both panes by line. `MergeView` is not used because it creates its own editors, while Ayaz' editors belong to buffers, panes and Vim.
- No persistent undo and no session restore in v1.

## Go ↔ frontend

Four channels, each for one job:

| Channel | Direction | Used for | Why |
|---|---|---|---|
| **Bindings** | FE → Go, request/response | open workspace, listing, read/write text, fuzzy query, config, start terminal/LSP | typed, generated TS |
| **Events** | Go → FE | `fs:changed`, `fs:rescan`, `index:ready`, `pty:exit`, `lsp:status` | small notifications |
| **Streams** | both ways, bytes | PTY I/O, LSP messages, agent (`acp`) messages, search results | ordered, no port, built for streams |
| **HTTP `/fs/`** | FE → Go, bytes | PDFs, images, images in Markdown | Range, browser cache, no Base64 |

Binding calls and streams are accepted only from the app's own page (`app.Guard`, an asset middleware): the desktop build of Wails checks no sender, and the HTML preview and browser tabs are frames that could otherwise call every binding. A new frame must never be unsandboxed or share the app's origin.

### Services (draft)

```go
// app/ – Wails service wrappers, draft
type WorkspaceService struct{ reg *workspace.Registry }

func (s *WorkspaceService) Open(root string) (Info, error)           // returns WorkspaceID
func (s *WorkspaceService) Close(ws string) error                    // stops watcher, LSP, PTYs
func (s *WorkspaceService) List(ws, dir string) ([]Entry, error)
func (s *WorkspaceService) ReadText(ws, path string) (TextFile, error)
func (s *WorkspaceService) WriteText(ws, path, content string, expectedMtime int64) (TextFile, error)

type IndexService struct{ /* ... */ }
func (s *IndexService) Query(ws, q string, limit int) []index.Match

type TerminalService struct{ /* ... */ }
func (s *TerminalService) Start(ws string, cols, rows int) (streamName string, err error)
func (s *TerminalService) Resize(id string, cols, rows int) error

type LspService struct{ /* ... */ }
func (s *LspService) Ensure(ws, lang string) (streamName string, err error) // starts server if needed
```

- `WriteText` takes `expectedMtime`: if the file changed on disk, it returns a conflict error instead of silently overwriting.
- Paths are always workspace-relative with `/`. Absolute paths exist only inside Go.
- The workspace ID isn't a secret, but it's checked against the registry. A window only knows its own.

### Terminal session

![Sequence: terminal session](diagrams/sequence-terminal.svg)

### LSP

![Sequence: connecting a language server](diagrams/sequence-lsp.svg)

- Each editor attaches at most one `LSPPlugin` (`editor/lsp.ts`), and CodeMirror's `setDiagnostics` replaces the whole lint set. Prose checking with `harper-ls` (`editor/prose.ts`, `ProseClient`) therefore uses its own JSON-RPC client on a second `lsp` stream and draws wavy `.cm-prose` decorations, leaving `tinymist`, `marksman` and `<Space>fd` untouched.

### External file change

![Sequence: external file change](diagrams/sequence-external-change.svg)

## Keyboard

![Keyboard routing](diagrams/keyboard-routing.svg)

- Vim stays in control inside the editor. We hook in via `Vim.defineEx` and `Vim.map`.
- The terminal has two modes like nvim: insert (everything goes to the shell) and normal (scrollback, copy, switch panes). Switch with `Ctrl-\ Ctrl-n` and `i`. `Ctrl-h/j/k/l` switch panes even from insert mode.
- Leader (`<Space>`) in Vim normal mode → commands. In insert mode Space is just a space.
- `⌘K` (`Alt+K`) mirrors every leader binding as a global chord (`withLeader` in `core/keymap.ts`), also in insert mode and without Vim; a shell keeps `<C-w>`, `<C-s>` and `Alt+K`. The Commands page in the settings lists every binding with its keys.
- Global shortcuts for places where Vim doesn't apply (terminal, insert mode): `Cmd+…` on macOS, `Ctrl+Shift+…` on Linux.
- Every key is configurable; the above are only defaults (Q22).

### Default keymap

Leader is `<Space>`. A selection of the defaults; the full list is in the command palette (`<Space>fk`) and `frontend/src/core/keymap.ts`. All of them can be changed in `keymap.json`.

| Keys | Command |
|---|---|
| `;` | `:` (command line) |
| `jk` (insert) | leave insert mode |
| `Esc` (normal) | clear search highlight |
| `Ctrl-h/j/k/l` | move between panes (also from terminal insert mode) |
| `<Space>e` | file tree |
| `<Space>ff` | find files |
| `<Space>fw` | project search (grep) |
| `<Space>fb` | buffers |
| `<Space>fo` | recent files |
| `<Space>fp` | switch project (recent folders, open folder) |
| `<Space>fk` | list keymaps |
| `<Space>fd` | diagnostics |
| `<Space>t` | terminal in the bottom panel |
| `<Space>tc` | terminal as a split on the right |
| `<Space>gg` | lazygit in a terminal |
| `gd` / `gr` | go to definition / references |
| `<Space>ca` | code action |
| `<Space>cr` | rename |
| `<Space>fs` / `<Space>fS` | document / workspace symbols |

Also in M2: `<C-w>s` / `<C-w>v` split, `<C-w>c` / `<C-w>q` close a pane, `<C-w>h/j/k/l` like `Ctrl-h/j/k/l`, `:sp`, `:vs`.
Outside Vim: find files `Cmd+P` (macOS) / `Ctrl+Shift+P` (Linux), command palette `Cmd+Shift+P` (macOS) and `F1` (both). Linux has no `Ctrl+Shift+P` palette because that chord is the file finder there (Q22 rule).
In the pickers: `Ctrl-n/p` or `Ctrl-j/k` move, `Enter` opens, `Esc` closes.

### User keymap

`keymap.json` in the config folder (macOS: `~/Library/Application Support/ayaz/`, Linux: `~/.config/ayaz/`), read at start:

```json
[
  { "keys": "<Space>p", "command": "find.files" },
  { "keys": "<Space>e", "command": "" },
  { "keys": "<D-o>", "command": "find.recent", "context": "global" }
]
```

- Keys in Vim notation: `<Space>`, `<C-x>` (Ctrl), `<D-x>` (Cmd), `<A-x>`, `<S-x>`, `<F1>`.
- `context`: `normal` (default; Vim normal mode and the file tree) or `global` (everywhere, also insert mode; meant for chords).
- A binding replaces the default with the same context and keys; `"command": ""` removes it.
- `"keymapPreset": "vscode"` in `settings.json` puts VS Code's chords (`core/keymap.vscode.json`) between the defaults and `keymap.json`; the start page sets it with "Standard keys".
- Command IDs: open the palette (`<Space>fk`). A broken file keeps the defaults and shows the reason in the status line.

### Settings

Ayaz also writes `AGENTS.md` there on every start (`app/agents.default.md` plus the three templates; `CLAUDE.md` points to it), so an AI model can change the settings without the repository.

`settings.json` in the same folder, read at start. Every key is optional; `languages` is keyed by file extension and overrides the values above it for those files:

```json
{
  "font": "JetBrains Mono",
  "fontSize": 14,
  "tabWidth": 4,
  "tabs": false,
  "wrap": false,
  "breadcrumb": true,
  "formatOnSave": false,
  "servers": {
    "zls": { "command": "zls", "extensions": ["zig"], "languageId": "zig" },
    "ruby-lsp": { "command": "ruby-lsp", "extensions": ["rb"] }
  },
  "languages": { "ts": { "tabWidth": 2 }, "c": { "formatOnSave": true } }
}
```

- `font` goes in front of the built-in monospace fonts (they stay as fallbacks for icons); `fontSize` is in px, for editor and terminal.
- `tabWidth` is the shown width of a tab and the indent; `tabs` indents with tabs instead.
- `wrap` is the default until `<Space>uw` toggles it; `formatOnSave` runs the language server's formatter on `:w`.
- `servers` connects custom language servers (`setUserServers` in `frontend/src/lang/userServers.ts`, `lookupServer` in `app/lsp.go`); `languageId` is optional and defaults to the first extension. Go reads only the global `settings.json` (never a file from the opened workspace), and a user entry overrides a built-in server of the same name or extension.
- `markdownHybrid` (`["tables", "code"]` by default) lists the Markdown elements the live view renders (`headings`, `text`, `links`, `lists`, `code`, `tables`, `images`); the rest stays source. `[]` is all source. The reading view and the docs are not affected. The Settings tab's Markdown page sets it per element (`Hybrid`/`Editor`) with a live preview drawn by `mdlive` itself (`shell/MdPreview.tsx`); the default set writes no line.
- The Git tab's Stash page (`shell/GitStash`) calls `internal/git/stash.go`; entries are addressed by hash, never by `stash@{n}`.
- `gitHistory` (`true` by default) shows the Git tab's History page; its `⋯` menu and `git.toggleHistory` write the same key.
- Workspaces (`shell/workspaces.ts`, up to five) each have their own layout tree; buffers and pane ids are shared. Hidden panes stay mounted (`visibility: hidden`), so terminals and scroll positions live on. The bottom panel belongs to all of them. `newPane`, `paneGap` and `workspaceLayouts` configure the tiling.
- `inlineBlame` (`false` by default) shows who last changed the cursor line, faded after its end; `<Space>ub` (`git.toggleInlineBlame`) writes the same key.
- `tasks` maps names to shell commands for `<Space>rr`, which also reads `package.json` scripts (run with the lockfile's package manager, else `packageManager`), `Makefile`, `Taskfile.yml` and shell/process tasks from `.vscode/tasks.json` (in priority order: `settings.json` before package.json before Makefile before Taskfile before VS Code).
- `prose` (`false` by default; `<Space>up` toggles it per session) enables spelling and grammar checks in Markdown, Typst and plain text files through `harper-ls`.
- `breadcrumb` (default `true`) shows the file path and enclosing classes/functions above the editor.
- Built in: `go` indents with tabs and formats on save, `md` wraps. A broken file keeps the defaults and says why in the status line.
- A language pack is a folder under `<config>/languages/<id>/language.json` (`app/langpacks.go`): commands for a server, formatter and debugger install, never code. It beats the built-in entry of the same server name or extension; `settings.json` (`servers`, `languages.<ext>.formatter`) beats the pack, while the global `formatter` only fills extensions without a pack or built-in formatter. An unknown key, a newline or other invisible character in a value, or an unknown `debugger` or `tests` name skips the whole pack. The marketplace (`app/langcatalog.go`) installs, updates and removes packs of the `languages` list in `ayaz-packs`: `PreviewLanguagePack` downloads and checks the file, the dialog shows every command in it, and `InstallLanguagePack` writes exactly those bytes by sha256, without a second download.
- A theme pack is a folder under `<config>/themes/<id>/theme.json` (`app/packs.go`, `installedThemes` in `theme/themes.ts`): the same spec as `themes` here, but with a required `extends` that names a built-in theme, and an id that may not be a built-in's name. A pack without a readable file, with broken JSON, an unknown key or with a different `id` in the file is listed with its problem and skipped. A `themes` entry of `settings.json` whose `extends` names a missing theme stays in the file and is listed with that problem too; only the theme in use falls back to the default. A pack that disappears outside the app is noticed at the next start: the running session keeps the pack list it read, and if the pack was the active theme, only the theme falls back to the default then — the rest of `settings.json` stays.
- `iconPack` (`""` by default) names an installed icon pack; an empty or unknown id keeps the editor's own glyphs and leaves the rest of `settings.json` alone. An icon pack is a folder under `<config>/icons/<id>/icons.json` (`app/packs.go`, `parseIconPacks`/`installIconPacks` in `theme/iconPacks.ts`): three maps of name → `[glyph, color]`, `file` (an extension without the dot, or a file name), `folder` (a folder name) and `symbol` (an LSP symbol kind, 1-26), with a Nerd Font glyph and a colour such as `#7e9cd8`; only `id`, `name`, `version`, `author`, `description`, `file`, `folder` and `symbol` are allowed, and a pack only has to name what it changes, since the editor's own glyphs stay as the fallback. A pack without a readable file, with broken JSON, an unknown key or a different `id` in the file is listed with its problem and skipped. A pack that disappears outside the app is noticed at the next start: the running session keeps the pack list it read, and the icons fall back to the editor's own glyphs — the rest of `settings.json` stays.
- The **marketplace** (`Cmd/Ctrl+Shift+X` or `Space x`, on macOS also *Ayaz → Marketplace…*, command `Open marketplace`, *x* on the start page) is a card grid of themes, icon packs, language packs and plugins with search, a kind filter, *All / Light / Dark* for themes and an *Installed* switch. A click on a card opens `shell/MarketPreview.tsx`: an installed theme or icon pack is drawn in a small copy of the app, an installed plugin runs on sample text. It is a viewer tab `market://` (`viewers/market.ts`, `shell/Marketplace.tsx`), and without a folder a page in place of the start page. `shell/usePackCatalog.ts` reads `index.json` of the `ayaz-packs` repository, `app/packcatalog.go` downloads, checks size and sha256 and only then writes the pack folder. A language pack shows every command before installing or updating, a plugin says what it may do. Removing a theme or icon pack in use writes the defaults back to `settings.json`; a pack that a `themes` entry extends stays (`shell/packRemove.ts`). Without a network the installed packs stay listed and removable, and *Retry* reads the catalogue again. Go announces changed theme and icon folders as `config:changed`, so every window follows.
- Settings (`Cmd+,`) is a tab like the marketplace (`settings://`, `viewers/settings.ts`) that shows these keys as a form with a category list; its **JSON file** page edits the same file raw in the editor, and its **Keymaps** page does the same for `keymap.json`. The files are read through the config folder as a workspace no window owns (`WorkspaceService.Config`). The page stays mounted per window, so unsaved edits survive closing the tab; closing the window asks once about them. Without a folder it takes the start page's place. Saving writes only the changed keys and keeps comments and order (`core/settingsJsonc.ts`), so a hand-written file stays readable. The **Themes** page (`shell/ThemeGallery.tsx`) lists built-ins and installed packs; an `All`/`Dark`/`Light` filter below Search narrows the list, and the selected row paints only the preview panel while the app keeps its theme. Arrows move, Enter and *Use theme* pick the selected row, Esc restores the applied theme. *Use theme*, the Light/Dark slots, their dropdowns and the *Transparent* switch write at once (`SettingsPage.applyFields` writes only those keys, so drafts on other pages stay unsaved) — unlike the Window page's *Glass* switch, which is a draft kept until Save. With `themeFollowsSystem` the app picks `themeLight` (default `paper`) or `themeDark` (default `frostnacht`) by `prefers-color-scheme` and repaints when the desktop switches; the page then edits one slot at a time and lists that tone, keeping the slot's own theme and broken packs visible, and the Window page's theme dropdown is disabled because a slot owns the theme. The page's **Icon packs** tab lists the built-in glyphs and the installed packs (a broken one with its problem), previews the selected pack's glyphs in the mini app, writes `iconPack` at once on a pick (`SettingsPage.applyFields`, like the themes). A theme or slot whose pack went away falls back to its default without discarding the rest of `settings.json`; the same goes for an icon pack, whose glyphs fall back to the editor's own. An unsaved raw JSON draft blocks these writes until it is saved or reverted. The page offers only what is built in or installed; *Get more* opens the marketplace tab. A transparent preview draws nothing of its own behind the surfaces; only a picture stored for that theme under `<config>/theme-backgrounds/` (`ThemeBackground`, `ChooseThemeBackground`) sits behind them. The picture is preview-only — the window itself does not draw it yet.

### Launch configurations

Debug runs can be described in `.ayaz/launch.json` or `.vscode/launch.json` (JSONC, VS Code's `configurations` list); for the same name `.ayaz` wins. Ayaz only reads these files. `<Space>dD` picks one, and `<Space>dd` repeats the last pick of the folder.

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    { "name": "Server", "type": "go", "request": "launch", "program": "${workspaceFolder}/cmd/server", "args": ["--port", "8080"], "env": { "DEBUG": "1" }, },
    { "name": "Current file", "type": "python", "request": "launch", "program": "${file}", "cwd": "${fileDirname}" },
  ],
}
```

- Variables: `${workspaceFolder}`, `${file}`, `${fileDirname}`, `${fileBasename}`. Any other `${…}` stops the start.
- `envFile` is one `KEY=value` file inside the folder; `env` wins over it.
- `preLaunchTask` names a project task; it runs as its own process (`app/runcommand.go`) and only exit code 0 starts the debugger.
- Ayaz handles `name`, `type`, `request`, `program`, `preLaunchTask`, `envFile` and `postDebugTask` (ignored) itself. Every other field goes to the debug adapter with the variables filled in; for Go, `mode: "auto"` becomes `debug` or `test`, and test mode gets a `cwd` if there is none.
- For Go, `mode` `auto` or `test` on a `_test.go` file debugs the package's tests in the package folder.

### Tests

A new test language is an adapter in `frontend/src/core/tests.ts` plus a finder in `frontend/src/editor/tests.ts`.

## UI rules

Every overlay (picker, menus, the clone dialog) looks and behaves the same:

1. It uses the `.picker` classes and tokens in `shell.css`: `--overlay`, `--edge-overlay`, `--radius-sm`, the shared shadow,
   `overlay-in`, and `.picker-backdrop` (dimmed, no blur). Blur only under `:root[data-glass]`. No colours of its own.
2. No uppercase labels with letter spacing, no rows of chips, no counter badges, no sparkles.
3. Icons are Nerd Font glyphs, as in the tree and on the start page. No icon library, no emoji.
4. Keyboard first: Esc closes, focus goes back where it was, shortcuts show as `<kbd>`.
5. Text is English, one language per screen.
6. Content that reads like a document (the docs) opens as a read-only editor tab (`docs://`), not as a modal.

## Adding a language

Python, Rust, C/C++, Java, C#, Vue, Svelte, Elixir, Nim, Terraform, Lua, Typst and LaTeX are language packs (`languageIds` gives single extensions their own LSP id, such as `c`): `lang/registry.ts` only colors them, and server, formatter, debugger and test runner come from `<config>/languages/<id>/language.json` (`app/langpacks.go`, `lang/packs.ts`). Debugger and test logic stay in the app, the pack switches them on.

Three ways to add a language, in order of effort:

1. **Do nothing (fallback highlighting):** Languages listed in `legacyLanguages` (`frontend/src/lang/legacy.ts`, backed by `@codemirror/legacy-modes`) highlight by extension, filename, and Markdown code-fence info string automatically. The fallback provides highlighting only: no LSP, no `formatOnSave`, no indentation rules, no debugger, and no structural text objects (`af`/`ic`).
2. **One entry in `settings.json`:** Add the server under `servers` in the global `settings.json` (`setUserServers` in `frontend/src/lang/userServers.ts`, `lookupServer` in `app/lsp.go`) — works immediately without rebuilding Go.
3. **Curated row in code:** Add a Lezer or stream parser entry in `frontend/src/lang/registry.ts`, the server command in `lspServers` (`app/lsp.go`), per-platform install hints in `INSTALL_TABLE` (`frontend/src/editor/lspInstall.ts`), and if needed a debug adapter in `frontend/src/debug/adapters.ts`.

## Extension points

| To add | Plugs into | Core changes |
|---|---|---|
| Another language | [Adding a language](#adding-a-language): `legacyLanguages` fallback, `servers` in `settings.json`, or a curated row in `lang/registry.ts` + `app/lsp.go` | none |
| Another debug adapter | `debug/` adapter + `app/dap.go`, same pattern as `lsp` | none |
| Another coding agent | `agent.command` in `settings.json` (any program that speaks ACP on stdio); `internal/acp`, `app/acp.go`, `agent/`, `shell/agent.ts` | none |
| Project tasks | `tasks` in `settings.json`, `package.json` scripts, `Makefile`, `Taskfile.yml` and `.vscode/tasks.json` (`core/projectTasks.ts`, `settings.json` > package.json > Makefile > Taskfile > VS Code; runs in a terminal) + quickfix parser | none |
| New Vim motions | `editor/vim/` | none |
| New file type | a new provider in `viewers/` | none |

## Security

Wails bindings can be called by any code in the WebView, including iframes. With the terminal service, that means any code in the WebView can start a shell. So foreign Markdown must **never** run code.

- Don't render raw HTML from Markdown (Q8). Later only with a sanitizer.
- Strict CSP via the asset middleware: `script-src 'self'`, no inline scripts, no `eval`.
- SVG only as `<img>`, never inline in the DOM.
- pdf.js without the scripting manager.
- No iframes for content.
- `fsserve`/`workspace` reject everything outside the root: `..`, URL-encoded variants, symlinks pointing out.
- `http(s)://` links open in the system browser, never in the WebView.
- LSP servers and the shell run with the user's rights, like in every editor.
- The coding agent runs with the user's rights too, and Ayaz cannot sandbox it. What Ayaz controls: the agent's commands run in Ayaz terminals (paths checked against the workspace), files go through Ayaz inside the workspace (`..` and outside paths refused), edits land in the buffer and reach the disk only after keep and `:w`, files its own shell changes are listed after the turn with undo, MCP servers come only from `agent.mcpServers` in `settings.json`, and permission questions are a list. Auto mode answers every question with "allow once". The API key is in the system keychain, or in a file only the user can read where there is none, never in `settings.json`, and the frontend cannot read it back.

## Decisions (ADRs)

| ADR | Title | Status |
|---|---|---|
| [0001](adr/0001-wails-v3.md) | Wails v3 instead of v2 or Tauri | **accepted** |
| [0002](adr/0002-codemirror-vim.md) | CodeMirror 6 + @replit/codemirror-vim | accepted |
| [0003](adr/0003-markdown-live-preview.md) | Live preview as our own CM6 extension on the Lezer tree | accepted |
| [0004](adr/0004-pdfjs-viewer.md) | pdf.js with the PDFViewer component | accepted |
| [0005](adr/0005-file-serving.md) | Files via asset middleware `/fs/` with a workspace jail | accepted |
| [0006](adr/0006-file-watching.md) | File watching with sgtdi/fswatcher v2 behind our own interface | accepted |
| [0007](adr/0007-fuzzy-in-backend.md) | File index and fuzzy matching in Go, written ourselves | accepted |
| [0008](adr/0008-bun-vitest.md) | Bun as package manager, Vitest as test runner | accepted |
| [0009](adr/0009-lsp-bridge.md) | LSP via @codemirror/lsp-client and Wails streams | accepted |
| [0010](adr/0010-command-registry.md) | Command registry at the center | accepted |
| [0011](adr/0011-viewer-provider.md) | Pane content as providers mounted into the DOM | accepted |
| [0012](adr/0012-react-shell.md) | React only for the shell | **accepted** |
| [0013](adr/0013-terminal.md) | Terminal with xterm.js, creack/pty and Wails streams | accepted |
| [0014](adr/0014-multiple-windows.md) | Multiple windows in one process, one workspace per window | accepted |
| [0015](adr/0015-languages.md) | Languages via Lezer packages + LSP servers from PATH | accepted |
| [0016](adr/0016-project-search.md) | Project search in Go, written ourselves | accepted |
| [0017](adr/0017-agent-acp.md) | Coding agent over ACP, Ayaz writes the files | accepted |

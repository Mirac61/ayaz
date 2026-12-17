# 05 – Roadmap

Updated 2026-12-11 · Each milestone was a vertical slice: afterwards the app starts and can do a bit more than before. What was built in detail and how it was tested is in the commit and PR history; this page is the overview.

- **[Own]** = I write it myself: worth learning, well-scoped, testable.
- **[Glue]** = wire up a library, little logic of our own.
- Every milestone also has to meet [When is a milestone "tested"?](04-testing.md#when-is-a-milestone-tested).

**Order:** first an editor with terminal and Markdown live preview I can use every day (M1–M6), then LSP and project search (M7–M9), then images and PDF (M10–M12), then windows and packaging (M13–M14). Markdown comes before LSP on purpose (Q27). The terminal comes early (M4) because it's a core requirement and sets up the stream pattern for LSP. File watching comes before it (M3), otherwise things done in the terminal (`git checkout`, codegen) never reach the editor.

![Milestones in order](diagrams/roadmap.svg)

## Phases

| Phase | Milestones | Goal | State |
|---|---|---|---|
| Phase 1 · Daily editor | M0–M6 | A folder, a tree, an editor with Vim, a terminal and Markdown that renders while you type. | done |
| Phase 2 · Code intelligence | M7–M9 | Language servers and project search. | done |
| Phase 3 · Viewers | M10–M12 | Images, PDFs and a separate Markdown preview. | done |
| Phase 4 · Shipping | M13–M14 | Several windows and packaging. | done |
| Phase 5 · Daily use | M15–M67 | Everything that came up while using it: sessions, Git, tasks, history, more languages, Vim fidelity. | done |
| Phase 6 · Debugger and polish | M68–M95 | Debugger for four languages, auto-update, Docs Hub, themes, releases, prose check, more languages, test runner, launch configurations, VS Code tasks, formatters, C#/.NET, diff and merge view, agent, Git history, Zig and Gleam. | done |
| Planned | The plans in the table below | Embedded debugger, C#, and more | planned |

## Done

M0–M5 have no date recorded.

### Phase 1 · Daily editor

| | What | What you get | Done |
|:--|:--|:--|:--|
| M0 | Skeleton, measuring, spikes | Empty Wails v3 window, build, measuring harness and the first spikes. | done |
| M1 | Open a folder, tree, edit and save a file | Open a folder; file tree, CodeMirror editor with Vim and highlighting, safe saving. | done |
| M2 | Commands, keymap, fuzzy finder, splits | Command registry with palette, configurable keymap, fuzzy finder, splits and buffer list. | done |
| M3 | File watching | The folder is watched; external changes (e.g. `git checkout`) show up in tree and buffers. | done |
| M4 | Terminal | A real PTY terminal (xterm.js) as bottom panel or as a pane. | done |
| M5 | Markdown live preview, inline | Markdown renders while you type: headings, emphasis, links, code, inline images. | done |
| M6 | Markdown live preview, blocks | Blocks too: code blocks, quotes, lists, task lists, tables, rules. | 2026-11-09 |

### Phase 2 · Code intelligence

| | What | What you get | Done |
|:--|:--|:--|:--|
| M7 | LSP for Go | gopls: diagnostics, completion, hover, go to definition, references, rename. | 2026-11-09 |
| M8 | Project search and quickfix | Parallel project search (literal or regex) with a quickfix list and replace. | 2026-11-09 |
| M9 | LSP for C/C++, web, Java | clangd, TypeScript/JavaScript, HTML/CSS/JSON and Java servers through one server table. | 2026-11-09 |

### Phase 3 · Viewers

| | What | What you get | Done |
|:--|:--|:--|:--|
| M10 | Image viewer | Image viewer with zoom and pan. | 2026-11-09 |
| M11 | PDF viewer | PDF viewer with page keys and full-text search. | 2026-11-09 |
| M12 | Separate Markdown preview and optional tabs | Separate Markdown preview as a second pane on the same buffer; optional tab bar. | 2026-11-09 |

### Phase 4 · Shipping

| | What | What you get | Done |
|:--|:--|:--|:--|
| M13 | Multiple windows and switching folders | Several windows and switching folders; closing a workspace stops its processes. | 2026-11-09 |
| M14 | Packaging and hardening | macOS app bundle, Linux desktop file and PKGBUILD, install guide. | 2026-11-09 |

### Phase 5 · Daily use

| | What | What you get | Done |
|:--|:--|:--|:--|
| M15 | File operations in the tree | Create, rename, trash and reveal files from the tree. | 2026-11-10 |
| M16 | Session per folder | The session (tabs, splits, cursors) is saved and restored per folder. | 2026-11-10 |
| M17 | Zoom | Zoom the whole window with `Cmd +`, `-`, `0`. | 2026-11-10 |
| M18 | Reopen closed tabs, back and forward across files | Reopen closed tabs; back and forward across files. | 2026-11-10 |
| M19 | Git in the gutter, branch in the status line (L2, first part) | Git branch in the status line, change marks in the gutter. | 2026-11-10 |
| M20 | Symbols | Symbols of the file and the workspace in the picker. | 2026-11-10 |
| M21 | Diagnostics as a list and in the status line | All diagnostics as a list; counts in the status line. | 2026-11-10 |
| M22 | Cleanup on save, line wrap | `:w` trims trailing spaces and ends with one newline; line wrap. | 2026-11-10 |
| M23 | Cmd+Q asks first | `Cmd+Q` asks first when any window has unsaved buffers. | 2026-11-10 |
| M24 | Comments, closing brackets, surround | Comment toggle (`gcc`), closing brackets, surround. | 2026-11-10 |
| M25 | LSP keys | LSP keys: hover (`K`), rename, code actions. | 2026-11-10 |
| M26 | settings.json | `settings.json` for font, size, tab width, wrap, format on save and more. | 2026-11-10 |
| M27 | Bundled symbols font | Bundled Symbols Nerd Font, so icons work without an installed Nerd Font. | 2026-11-10 |
| M28 | Welcome page with keys | The start page of a window without a folder lists recent folders and the first keys to know. | 2026-11-10 |
| M29 | Git status in the tree (L2, second part) | Git status colours in the file tree. | 2026-11-10 |
| M30 | Diff against HEAD (L2, last part) | Diff against HEAD in the editor. | 2026-11-10 |
| M31 | Filter the tree | Filter the tree by typing. | 2026-11-10 |
| M49 | Hot exit | Unsaved buffers are kept in swap files and come back after a crash or quit. | 2026-11-10 |
| M50 | Local history | Every save keeps the text it replaced; restore from a picker. | 2026-11-10 |
| M51 | Big files and repositories measured | Big files and big repositories measured; very long lines open as plain text. | 2026-11-10 |
| M52 | Tasks | Tasks from `settings.json` run in a terminal split, errors go to quickfix. | 2026-11-10 |
| M53 | Shell integration | `ayaz file[:line[:col]]` opens a file in the running app; OSC 7 tracks the shell's folder. | 2026-11-10 |
| M54 | Semantic tokens | Semantic token colours from the language server. | 2026-11-10 |
| M55 | Structural text objects | Structural text objects: function, class, argument (`af`, `ac`, `aa`). | 2026-11-10 |
| M56 | Document highlight | Other occurrences of the symbol under the cursor are highlighted. | 2026-11-10 |
| M57 | Sticky scroll | Sticky scroll: the enclosing functions and classes stay at the top. | 2026-11-10 |
| M58 | Call hierarchy | Call hierarchy (callers and callees) into the quickfix list. | 2026-11-10 |
| M59 | Completion: extra edits, snippets | Completion applies extra edits and snippets. | 2026-11-10 |
| M60 | Inline blame | Inline git blame for the cursor line. | 2026-11-10 |
| M61 | Stage hunks | Stage and unstage single hunks. | 2026-11-10 |
| M62 | Merge conflicts | Merge conflict blocks are found and coloured in every editor. | 2026-11-10 |
| M63 | Vim fidelity | About 90 daily nvim commands covered by browser tests; Vim gaps closed. | 2026-11-10 |
| M64 | Release readiness | CI runs browser and E2E tests on macOS and Linux with a real gopls. | 2026-11-10 |
| M65 | UX pass | UX pass from an unattended session: picker previews and polish. | 2026-11-11 |
| M66 | More languages, Typst and LaTeX | Highlighting and servers for Python, Rust, YAML, TOML, shell, SQL, XML, PHP, Lua, Typst, LaTeX. | 2026-11-11 |
| M67 | Small daily things | Small daily things, e.g. pasting an image into Markdown saves it next to the file. | 2026-11-11 |

### Phase 6 · Debugger and polish

| | What | What you get | Done |
|:--|:--|:--|:--|
| M68 | Debugger: program stderr | The debugged program's stderr shows up in the output buffer. | 2026-11-11 |
| M69 | Debugger: adapter table and stdio mode | Debug adapter table instead of Go-only launching. | 2026-11-12 |
| M70 | Debugger: conditional breakpoints, logpoints and hit counts | Conditional breakpoints, logpoints and hit counts. | 2026-11-12 |
| M71 | Debugger: watch expressions | Watch expressions. | 2026-11-12 |
| M72 | Debugger: program stdin and runInTerminal | Program stdin through `runInTerminal`. | 2026-11-12 |
| M73 | Debugger: Python with debugpy | Python debugging with debugpy. | 2026-11-12 |
| M74 | Debugger: Rust, C, C++ with lldb-dap | Rust, C and C++ debugging with lldb-dap. | 2026-11-12 |
| M75 | Git staging tab, platform-specific install hints and Windows hardening | Git staging tab, install hints per platform, Windows hardening. | 2026-11-12 |
| M76 | Platform-independent in-app auto-update and local release workflow | In-app auto-update and a local release workflow. | 2026-11-12 |
| M77 | Docs Hub | The in-app docs as a page with categories, reading mode, light mode and a table of contents. | 2026-11-13 |
| M78 | Git remotes and cloning | Fetch, pull, push and rebase, a clone dialog, remote actions as icons in the sidebar. | 2026-11-13 |
| M79 | Themes and start page | Eleven built-in themes, a ligatures setting, a start page with recent folders as a star chart. | 2026-11-13 |
| M80 | Standard mode and HTML preview | Non-Vim standard mode (`Cmd/Ctrl+Shift+M`) and an internal browser preview for HTML. | 2026-11-14 |
| M81 | Release automation | release-please writes the release PR and `CHANGELOG.md`; multi-platform packaging. | 2026-11-14 |
| M82 | Small daily things, part 2 | GitHub links, search resume and TODO list, history restore, task placeholders, terminal file links. | 2026-11-16 |
| M83 | Quality of life | A "plain text" hint in the status bar for files with a very long line, and duplicating a file in the tree with `c`. | 2026-11-17 |
| M84 | Prose check | Spelling and grammar in Markdown, Typst and plain text with `harper-ls` (`prose` in `settings.json`, off by default, `<Space>up` toggles per session), wavy underlines and replacement suggestions on hover, hit count in the status bar. | 2026-11-28 |
| M89 | More languages | Fallback highlighting from `@codemirror/legacy-modes` (`legacyLanguages` in `frontend/src/lang/legacy.ts`) and custom language servers under `servers` in `settings.json` (`setUserServers`, `lookupServer`) without rebuilding Go. | 2026-11-28 |
| M86 | Test runner | The test at the cursor, the file or all tests (`<Space>rn`/`rf`/`ra`, `rt` again) for Go, JavaScript/TypeScript and Python, pass or fail in the gutter, failures in quickfix, and one Go test in the debugger (`<Space>rd`). | 2026-12-09 |
| M87 | Launch configurations | `launch.json` in VS Code's format from `.ayaz/` or `.vscode/`, picked with `<Space>dD`: program, arguments, environment, `envFile`, folder and `preLaunchTask`. | 2026-12-09 |
| M88 | VS Code tasks | Read shell and process tasks from `.vscode/tasks.json` (`args`, `options.cwd`, `options.env`, `${workspaceFolder}`) and offer them in `<Space>rr` after `settings.json`, Makefile and Taskfile tasks. | 2026-12-09 |
| M89 | Breadcrumb panel | The file path and the functions and classes around the cursor in a line above the editor; a click jumps to its start; "breadcrumb": false in settings.json turns it off; fulfills the M57 status line item. | 2026-11-18 |
| M90 | Formatters | shfmt, ruff and stylua are built in (#188); prettier and other tools are opt-in through `formatter` in `settings.json`, and a missing formatter says how to install it (#192). | 2026-12-09 |
| M91 | C#/.NET | C# highlighting and the Roslyn language server with pull diagnostics (#195, #196), dotnet tasks from `.sln`, `.slnx` and `.csproj` in `<Space>rr` (#197), and debugging with netcoredbg (#198). | 2026-12-09 |
| M92 | Diff and merge view | The side-by-side diff marks changed lines and scrolls both sides line by line; `<Space>gI` (`:Gdiffindex`) compares with the index and follows a stage; `<Space>mv` (`:Gmerge`) opens ours, the file with its conflict markers and theirs side by side. A comparison names the file once, its sides carry only their version (HEAD, INDEX, OURS, THEIRS) and one comparison is open at a time. Every conflict block in any editor has Accept ours, Accept theirs and Accept both buttons above it, and the first block of a file with several also Accept all ours and Accept all theirs (also in the palette). | 2026-12-09 |
| M93 | Agent (ACP) | A coding agent as a subprocess over the Agent Client Protocol, as a panel on the right (`<Space>It`; `<Space>I` asks, `<Space>Ia` picks Claude, OpenCode or your own command). The question can carry `@file` and the selection, `/` lists the agent's commands and skills. Model, effort and Ask/Auto/Plan from the panel. Edits the agent writes go into the buffer as a diff with a keep and an undo button per block (`<Space>Iy` / `<Space>Il` for all); permission questions are a list. Earlier conversations (`<Space>Ih`), a title the agent writes, sign-in under Settings > Agent (own login or an API key kept in the keychain). The answer draws ```mermaid and ```plantuml fences as pictures and Markdown tables as tables. The question takes pasted or dropped images (sent as image blocks, a click opens them large) and other files (a PDF, a log) as `resource_link`s; a Finder drop goes through the native window event, like the file tree's. | 2026-12-11 |
| M94 | Git history | The History page lists the commits and opens their files and diffs (#167, #217); `<Space>gH` shows the history of a file (#193), `<Space>gR` of the selected lines, with copy hash and open on origin (#218). | 2026-12-10 |
| M95 | Zig and Gleam | Stream tokenizers in `frontend/src/lang/streams.ts` for `.zig`, `.zon` and `.gleam`: comments, strings, numbers, keywords and types; colours only, no LSP and no indent rules. | 2026-12-13 |

## Planned

Plans written on 2026-11-16, each split into tasks with one PR per task. The plan documents are in `docs/plans/` of the main folder and are not committed yet.

| Group | Plan | What it is about |
|:--|:--|:--|
| Run and debug | Embedded debugger | Debug a Pico with OpenOCD and GDB over CMSIS-DAP: flash, breakpoints, steps, variables, CPU registers. |
| Languages | Embedded basics | Build and flash Pico-SDK (CMake) projects, colour assembler and linker files, clangd with the cross compiler; ESP32 later. |
| Languages | Vue TypeScript bridge | Vue 3 files with `<script setup lang="ts">`: forward Volar 3's `tsserver/request` to a TypeScript server, mirror documents and merge its diagnostics. Plan: `docs/plans/2026-12-11-vue-typescript-bridge-plan.md`. |
| Editor | Vim fidelity | Vim patterns instead of JavaScript patterns in `:s` and `:g`, `:retab`, and the text-object details that differ from Vim. |

## Open

Small UI items from the old "Extended" list that are not done, and what is still open in a finished milestone.

| | What | Notes |
|:--|:--|:--|
| E4 Status line | Encoding and powerline shapes like lualine bubbles | Git branch and diagnostics came with M19 and M21. |
| E6 Scrolling and motion | Smooth scrolling, animated indent scope | Check that 120 fps holds. |
| E9 Theme | Follow the desktop theme (caelestia) | More themes are done (M79). |
| E11 Agent | Inline agent at the cursor like Zed | Removed in 2026-11 (canned answers only); the Agent (ACP) panel (M90) replaced it. An inline agent at the cursor is still missing. |
| E12 Packs and plugins | Extended, not planned | Language, snippet and keymap packs as JSON in the `ayaz-packs` catalogue (built on `servers` in `settings.json` and the theme/icon pack install), later real plugins with a sandbox and a stable API. Parked on 2026-12-14. |
| Prose check (M84) | Separate client, not in diagnostic lists, full sync, no restart, no dictionary, no LaTeX | `ProseClient` (`editor/prose.ts`, `proseCheck`, `proseLanguage`, `proseActions`) runs beside `@codemirror/lsp-client` rather than adding multi-server support to `LSPPlugin`, so `K`, `<Space>ca` and `<Space>fd`/`]d` do not include `harper-ls` hits. Synchronisation sends the full document text without crash restart, command-only dictionary actions ("Add to dictionary") and `ltex-ls` are not supported, LaTeX (`.tex`) is excluded, and `prose` is off by default until enabled in `settings.json` or per session with `prose.toggle` (`<Space>up`). |
| More languages (M89) | Highlighting-only fallback, no custom parser in settings, extensionless files, missing modes | The `@codemirror/legacy-modes` fallback (`legacyLanguages`) has no LSP, no indentation rules, no structural text objects (`af`/`ic`) and no file-tree icons of its own. A custom server under `servers` in `settings.json` cannot pick a highlighting package, `languageId` defaults to the first extension, and files without an extension (such as `Makefile`) only match through the filename list in code. Zig and Gleam use the stream tokenizers in `frontend/src/lang/streams.ts` (colours only, no LSP). |
| Test runner (M86) | Text output only, top-level tests, no coverage, Rust and C# missing | The runner's output is read as text, not as JSON. Go subtests are not found on their own, only Go tests can be debugged, only Go says when the tests did not build, there is no coverage, and Rust and C# have no adapter yet. `go test` names a failing line by file name only; `<Space>rn` and `<Space>rf` pass the package folder so the quickfix entry opens the right file, while `<Space>ra` (`go test ./...` in the module of the open file) still cannot map a bare name to its package. A Go module in a subfolder runs with `go test -C <module>`; the package path is relative to that module, and `<Space>ra` runs the module of the open file, not every module of the workspace. |
| Launch configurations (M87) | No `${env:NAME}`, attach or `compounds` | `${env:NAME}`, `${command:…}`, attach, `postDebugTask` and `compounds` are missing, and `envFile` takes one file. A running `preLaunchTask` cannot be cancelled (10 minute limit). The `type` names of the VS Code extensions are not checked against the extensions. |
| VS Code tasks (M88) | Shell/process and `${workspaceFolder}` only, no problem matchers, `dependsOn` or platform overrides, read-only on open | Only `shell` and `process` tasks (or tasks without `type`) with a string `label` and `command` are loaded; extension task types (`npm`, `cmake`, `typescript`) and `dependsOn`-only tasks without a command are skipped. Only `${workspaceFolder}` is expanded (in `label`, `command`, `args`, `options.cwd` and `options.env`); any other `${…}` variable in `label`, `command`, `args`, `options.cwd` or `options.env` skips the task. Problem matchers, platform overrides (`windows`, `osx`, `linux`) and `dependsOn` on command tasks are ignored; output is parsed with Ayaz's own problem matcher (`core/tasks.ts`), and columnless GNU assembler errors (`main.S:12: Error: …`) still need a manual check. Background tasks (`isBackground`) run in a terminal split like any other task and do not work as a `preLaunchTask` when they never exit. `.vscode/tasks.json` is read-only (never written by Ayaz) and is read when opening `<Space>rr`, without watching the file for changes. |
| Breadcrumb (M89) | Only four languages, text heuristics on the first line, click jumps only, no dropdown or tree | Scopes are read from the Lezer tree of Go, JavaScript/TypeScript, C/C++ and Java; all other files (Rust, Python, Markdown headings) show only the path. The name comes from a text heuristic on the line where the scope opens. A click on a scope jumps to its start and focuses the editor; there is no dropdown to pick siblings and clicking a path part does not open or reveal the tree. More than three scopes or long paths are cut with an ellipsis. |
| Diff and merge view (M92) | No spacers, no three-way alignment, marks against the result only | The sides line up by line (a side does not stand still on an inserted block with blank space, because `@codemirror/merge` has no public spacers) and `MergeView` is not used, since it builds its own editors while Ayaz' editors hang on buffers, panes and Vim. A conflict is resolved with the buttons above its block or with `<Space>mo`/`mt`/`mb` (the buttons are text links in the editor, not part of a three-way editor); there is no three-way alignment and no pick per line. In the merge view ours and theirs are marked against the file in the middle, and the middle only against ours, not against the common base (stage 1 loads as `stage://1/…` but is not shown). There is no comparison with an arbitrary commit or between two branches. Marks are rebuilt for the whole file after every edit pause, which can lag on very large files. After `git add` the merge sides stay open and empty. |
| Agent (M93) | Textual path check, no session resume, tested mostly with a fake agent | Writes through `fs/write_text_file` are reviewed as diffs; files changed by the agent's own shell are compared after the turn and offered with undo. Agent commands run in Ayaz terminals, and `agent.mcpServers` from `settings.json` is passed on at `session/new`. Auto allows every request, commands included. The path check is textual: a symlink inside the workspace that points out is not resolved. Earlier conversations are read-only copies in the browser storage (30 per workspace); the agent does not resume them (no `session/load`, so MCP servers are not sent there either). A real run is checked only as far as start, commands, model and mode of `@agentclientprotocol/claude-agent-acp` 0.16; a whole prompt with the real model, `opencode acp` and Linux are not. Windows (and Linux without `secret-tool`) keep the API key in a file in the config folder that only the user can read, not in a keychain. The title comes from the agent itself when it sends one within 3 s of the first answer (Claude's adapter 0.117.1 does); otherwise Ayaz asks for it in a short extra session, closed afterwards when the agent offers `session/close`. Each Claude session is its own CLI process with the user's MCP servers, so roughly 0.6–1 GB beside Ayaz's own ~160 MB. |

---

## What I write myself, and why

| Module | Why it's worth writing |
|---|---|
| `workspace` (jail, atomic write, registry) | security, data loss, learn fuzzing |
| Fuzzy matcher + index | algorithm, benchmarks |
| Command registry + keymap | the core of the controls, small and pure |
| Splits/buffer model + bottom panel | tree data structure, easy to test |
| PTY output batching | concurrency, latency vs. throughput |
| LSP framing + process management | protocol, processes, concurrency |
| Project search + quickfix | worker pool, streaming, cancellation |
| `mdlive` | CM6 decorations, pure functions |
| Lezer → DOM (separate preview) | tree traversal, escaping |
| Virtualized file tree | DOM performance |
| Custom Vim motions | well-scoped via `defineMotion` |

Everything else (Wails setup, CM6/Vim/language config, xterm.js, LSP clients, pdf.js, image viewer, fswatcher adapter, `fsserve` wrapper, packaging) is glue.


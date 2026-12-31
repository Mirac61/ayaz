<div align="center">

<img src="docs/branding/ayaz-frost-dock.svg" width="104" alt="The Ayaz icon: an ice crystal on a dark square">

# Ayaz

**A calm code editor for people who keep their hands on the keyboard.**<br>
Neovim-style editing, Markdown that renders while you type, PDFs, images and a real terminal, in one fast window.

[![CI](https://github.com/Mirac61/ayaz/actions/workflows/ci.yml/badge.svg)](https://github.com/Mirac61/ayaz/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Mirac61/ayaz?color=8fd0ff)](https://github.com/Mirac61/ayaz/releases/latest)
![macOS · Linux · Windows](https://img.shields.io/badge/macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-0c0f14)
[![License: PolyForm Shield](https://img.shields.io/badge/license-PolyForm%20Shield-0c0f14)](LICENSE)

[Install](#install) · [First start](#first-start) · [Highlights](#highlights) · [Keys](#keys) · [Docs](#develop)

<img src="docs/media/demo.gif" alt="Demo: the first-start page switches the theme live and picks VS Code shortcuts with Vim, then a Go file is edited the Vim way, run in the built-in terminal, and the project's README opens rendered" width="100%">

<sub>Recorded straight from the app by a script, played at 1.5×. <a href="docs/media/demo.mp4">Watch it at normal speed in full quality</a>.</sub>

</div>

## Why Ayaz

The editors I use each miss one thing. VSCodium is heavy. Neovim can't show a PDF or an image, and has no Markdown that renders while you type. Obsidian wants a vault and isn't a code editor.

Ayaz opens any folder, keeps your hands on the keyboard, and keeps its own state (session, history, unsaved changes) outside your project. It is written in Go ([Wails v3](https://v3.wails.io)) and TypeScript ([CodeMirror 6](https://codemirror.net)).

- **Vim or VS Code, your call.** Modal editing with `Space` as the leader, VS Code's shortcuts, or both at once.
- **Documents next to code.** Markdown renders as you type, PDFs and images open in the same panes as text.
- **A real terminal.** A PTY, so `htop`, `lazygit` and `nvim` work, and `file:line:col` in the output opens the file.
- **Language servers.** Go, TypeScript, HTML/CSS, YAML and more built in; Python, Rust, C/C++, Lua and others as language packs, with diagnostics, completion, rename and code actions; a missing server comes with an install button.
- **A coding agent beside your code.** Claude or OpenCode over the Agent Client Protocol, one key away.

Daily-driven on macOS and Arch Linux/Hyprland. Windows builds ship with every release but are barely tested. Free to use, also at work; the source is available, but not open source (see [License](#license)).

## Install

| System | Download | First start |
|---|---|---|
| macOS (Apple silicon) | [`ayaz-macos-arm64.dmg`](https://github.com/Mirac61/ayaz/releases/latest) | Drag `ayaz.app` into `/Applications`. It isn't notarized: open it once, then *Open Anyway* under System Settings → Privacy & Security. |
| Linux (x64) | [`ayaz-linux-amd64.run`](https://github.com/Mirac61/ayaz/releases/latest) | `chmod +x ayaz-linux-amd64.run && ./ayaz-linux-amd64.run` installs into `~/.local`, no root. Needs GTK4 and WebKitGTK 6. |
| Windows 10/11 (x64) | [`ayaz-windows-amd64-setup.exe`](https://github.com/Mirac61/ayaz/releases/latest) | Per-user installer, no admin prompt. SmartScreen warns about the unsigned installer: *More info → Run anyway*. |

<details>
<summary>All downloads, packages and building from source</summary>

<br>

Every file is on the [latest release](https://github.com/Mirac61/ayaz/releases/latest), with checksums in `SHA256SUMS`.

| File | Platform | First start |
|---|---|---|
| `ayaz-macos-arm64.dmg` | macOS, Apple silicon | Open it and drag `ayaz.app` into `/Applications`. Not notarized either: use the same *Open Anyway* step as the zip. |
| `ayaz-macos-arm64.zip` | macOS, Apple silicon | Move `ayaz.app` to `/Applications`. It isn't notarized: open it once, then allow it under System Settings → Privacy & Security → *Open Anyway*, or run `xattr -dr com.apple.quarantine /Applications/ayaz.app`. |
| `ayaz-windows-amd64-setup.exe` | Windows 10/11, x64 | Guided per-user installer into `%LOCALAPPDATA%\Programs\Ayaz` (no admin prompt), with Start menu and Desktop shortcuts; uninstall under Apps. SmartScreen warns about the unsigned installer: *More info → Run anyway*. Needs WebView2. |
| `ayaz-linux-amd64.run` | Linux, x64 | `chmod +x ayaz-linux-amd64.run && ./ayaz-linux-amd64.run` installs into `~/.local` without root: binary, app-menu entry and icon. `./ayaz-linux-amd64.run --uninstall` removes them; the in-app updater keeps working. Needs GTK4 and WebKitGTK 6 (`libgtk-4-1` + `libwebkitgtk-6.0-4` on Debian/Ubuntu). |
| `ayaz-linux-amd64.deb` / `.rpm` | Linux, x64 | System-wide install: `sudo apt install ./ayaz-linux-amd64.deb` or `sudo dnf install ./ayaz-linux-amd64.rpm`; the package pulls `libgtk-4-1` and `libwebkitgtk-6.0-4` (Debian/Ubuntu) or `gtk4` and `webkitgtk6.0` (Fedora). |
| `ayaz-linux-amd64.tar.gz` | Linux, x64 | Manual install or the in-app updater: put `ayaz` on your `PATH` and `ayaz.desktop` in `~/.local/share/applications`. Needs GTK4 and WebKitGTK 6. |
| `ayaz-windows-amd64.zip` | Windows 10/11, x64 | Unzip and run `ayaz.exe`. SmartScreen warns about the unsigned exe: *More info → Run anyway*. Needs WebView2. |

Building from source requires Go, Bun, Task and the Wails CLI; then `task install` does the rest. Details, plus the language servers to install, are in [docs/building.md](docs/building.md).

</details>

## First start

<img src="docs/media/setup.png" alt="The first-start page: six theme samples, Shortcuts set to VS Code, Vim mode on" width="100%">

The first window asks a few things once: a theme (the window follows as you pick), VS Code or Ayaz shortcuts, Vim mode on or off, the editor font and size, format on save and the coding agent. Every answer lands in `settings.json`, so nothing is hidden. *Skip for now* (`Esc`) leaves everything as it is and asks again next time.

## Usage

Start Ayaz from a terminal:

```sh
ayaz ~/code/project               # open a folder
ayaz main.go:12                   # jump to a line in the running window of that folder
ayaz remote user@host:/path       # open a remote folder over SSH
ayaz container ~/code/project     # open a folder in its dev container
EDITOR="ayaz --wait" git commit   # git waits until you close the buffer
```

## Highlights

<table>
<tr>
<td width="50%"><img src="docs/media/markdown.png" alt="A README rendered in the reading view: headings, a code block, a table and a task list"></td>
<td width="50%"><img src="docs/media/terminal.png" alt="A Go file above the built-in terminal, which shows go run printing the forecast"></td>
</tr>
<tr>
<td><b>Documents.</b> Markdown renders while you type, with a reading view, a side-by-side preview, an outline and five skins. PDFs and images open in the same panes as text.</td>
<td><b>Terminal.</b> A real PTY (xterm.js) under your code, so <code>htop</code>, <code>lazygit</code> and <code>nvim</code> work. <code>file:line:col</code> in the output opens the file.</td>
</tr>
</table>

| Area | What you get |
|---|---|
| Vim | An emulation, not Neovim: [`@replit/codemirror-vim`](https://github.com/replit/codemirror-vim) plus Ayaz's own extensions. Supported: motions, text objects (also structural ones such as functions and arguments), operators, `.`, registers, macros, visual and block mode, `:` commands, surround, and Vim patterns in `/`, `?`, `:s`, `:g` and `:v`. Not supported: Vimscript, Lua config, plugins, and 100 % compatibility with Vim |
| Languages | Language servers. Built in: Go, TypeScript/JavaScript, HTML/CSS/JSON, YAML, TOML, Dockerfile and Markdown. As language packs (marketplace, `Cmd/Ctrl+Shift+X`): Java, C#, C/C++, Rust, Python, Vue, Svelte, Elixir, Nim, Terraform, Lua, Typst and LaTeX. With a server you get diagnostics, completion, hover, go to definition, rename, code actions, semantic colours, call hierarchy. A missing server offers an install button instead of failing. Zig and Gleam are highlighted without a server |
| Debugging | Go (Delve); Python (debugpy), C, C++ and Rust (lldb-dap) and C# (netcoredbg) with their language packs: breakpoints, stepping, variables |
| Git | Gutter marks, status in the tree, diff against HEAD, inline blame, stage and reset hunks, merge-conflict helpers |
| Navigation | Project search and replace, fuzzy file finder, command palette, quickfix list, project tasks |
| Agent | Claude or OpenCode next to your code over the Agent Client Protocol, with the open file and selection as context |
| Folders | One per window, session and unsaved changes restored, local file history, a start page with your recent folders. Updates come from the GitHub releases |

## Keys

Everything is a command with an ID. The leader key is `Space`; `⌘K` (`Alt+K` on Linux and Windows) does the same. `<Space>fk`, `⌘K f k` or the Commands page in the settings list them all. With VS Code shortcuts on, `⌘P`, `⇧⌘P`, `⇧⌘F`, `⌘B` and `` Ctrl+` `` work as you know them.

| Keys | Does |
|---|---|
| `<Space>ff` / `fw` / `fk` | find files / search text / command palette |
| `<Space>e` / `t` | file tree / terminal panel |
| `<Space>mr` / `mp` | Markdown reading view / preview split |
| `<Space>ms` / `mh` | Markdown skin / outline |
| `<Space>cr` / `ca` | rename / code action |
| `<Space>gb` / `gd` / `gg` | blame / diff / lazygit |
| `<Space>dd` / `db` / `dc` | start debugging / breakpoint / continue |
| `<Space>I` | ask the coding agent |
| `<C-w>v` / `s` | split right / down |

## Configure

Three JSON files, created on first start with comments that explain the format. `Cmd+,` (Linux and Windows: `Ctrl+,`) opens them in a Settings tab; a saved file applies without a restart.

| File | Controls | Defaults |
|---|---|---|
| `settings.json` | font, theme and colours, keys, tab width, wrapping, format on save, sidebar, agent, project tasks, per-language overrides | [`settings.default.json`](app/settings.default.json) |
| `keymap.json` | key bindings by mode and command ID | [`keymap.default.json`](app/keymap.default.json) |
| `snippets.json` | your own snippets per language | [`snippets.default.json`](app/snippets.default.json) |

They live in `~/Library/Application Support/ayaz` (macOS), `~/.config/ayaz` (Linux) or `%AppData%\ayaz` (Windows).

## Marketplace

`Cmd/Ctrl+Shift+X`, `Space x` or, on macOS, *Ayaz → Marketplace…* lists the themes, icon packs, language packs and plugins of [ayaz-packs](https://github.com/Mirac61/ayaz-packs): search, filter, install, update, remove. Settings only switches between what is installed.

## Plugins (test version)

A WASI program in `<config folder>/plugins/` becomes the command `Plugin: <name>`: text in, text out, no files or network. Loading a plugin has no time or memory limit and WebAssembly tables are not limited, so only run plugins you trust. See [examples/plugins](examples/plugins/README.md). Installed plugins are listed in the marketplace (`Cmd/Ctrl+Shift+X`, command `Open marketplace`), with Remove and *Reload plugins*; the same list installs and updates the plugins of the [ayaz-packs](https://github.com/Mirac61/ayaz-packs) catalogue, checked against its sha256.

## Develop

```sh
wails3 dev                            # hot reload
task test                             # Go, typecheck, Node and browser tests
task bench                            # Go benchmarks, local only, prints the K9/K10/K15 budgets
bun run --cwd frontend test:browser   # browser tests (WebKit, also in CI)
bun run --cwd frontend e2e            # Playwright against the server build; CI runs the editor/tree/search/git smoke set
```

Running `bin/ayaz-server` directly binds `127.0.0.1` and prints `AYAZ_URL=http://127.0.0.1:<port>/?token=...` to stdout (requests without the token or session cookie return `401`). Set `AYAZ_SERVER_TOKEN` for a fixed token, or `AYAZ_ALLOW_NONLOCAL=1` to keep a non-loopback `WAILS_SERVER_HOST`.

The code is split into Wails services in `app/`, Go packages in `internal/` and the React and CodeMirror frontend in `frontend/src/`.

```mermaid
flowchart LR
  UI["React + CodeMirror 6 + xterm.js (frontend/)"] <-->|Wails v3 Bindings| App["Wails Services (app/)"]
  App --> Core["Go Packages (internal/)"]
  Core --> LSP["LSP / DAP Clients"]
  Core --> PTY["Native PTY & Git"]
  Core --> WASI["WASI Plugin Runtime"]
```

Where to read on:

| Read | For |
|---|---|
| [Architecture](docs/02-architecture.md) | how the Go services, the frontend and Wails fit together, with diagrams |
| [Testing](docs/04-testing.md) | what runs where, and what you have to run yourself |
| [Decisions](docs/adr/) | one short record per big choice: Wails, CodeMirror, the terminal, search and more |
| [Building](docs/building.md) | building from source, installing the language servers and debug adapters |
| [Vision](docs/00-vision.md) | why Ayaz exists and what it leaves out on purpose |
| [Performance](docs/03-performance.md) | the budgets and how they are measured |
| [Roadmap](docs/05-roadmap.md) | every milestone and what is still open |
| [Manual checks](docs/07-manual-checks.md) and [Windows](docs/08-windows.md) | what no automated test reaches |

## Contributing

Bug reports and ideas go into [issues](https://github.com/Mirac61/ayaz/issues). A pull request should be one change with a test next to the code it touches; run the checks from [Develop](#develop) first, since CI covers the Go, Node, browser and E2E smoke suites but not the full E2E run. Reports from Windows are especially welcome: [docs/08-windows.md](docs/08-windows.md) lists what to check first. Forking to prepare a pull request is fine. I decide what gets merged. By sending a pull request you agree that your contribution is licensed under the same terms as Ayaz and that I may relicense it together with the rest of the project.

## License

Copyright © 2026 Mirac. Ayaz is under the [PolyForm Shield License 1.0.0](LICENSE). You may use, change and share it, privately and commercially. The one thing you may not do is offer Ayaz or a modified version as a product that competes with it. The source is available but the license is not an open-source license. Notices for bundled third-party software are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

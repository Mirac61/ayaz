# Build and install from source

Needs **Go**, **[Bun](https://bun.sh)**, **[Task](https://taskfile.dev)** and the Wails CLI:

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
git clone https://github.com/Mirac61/ayaz && cd ayaz
task install
```

`task install` builds the app and installs it for the current user:

| Platform | What it does | Extra requirements |
|---|---|---|
| macOS | builds `bin/ayaz.app`, copies it to `/Applications/Ayaz.app` | Xcode Command Line Tools |
| Linux | binary to `~/.local/bin/ayaz`, launcher entry to `~/.local/share/applications` | `gtk4`, `webkitgtk-6.0` and their `-dev` packages |
| Windows | `ayaz.exe` to `%LOCALAPPDATA%\Ayaz` and a Start menu shortcut | WebView2 (part of Windows 11) |

Arch Linux can use the package instead: `cd build/linux/arch && makepkg -si`.

For hot reload use `wails3 dev`; for a binary only, `task build` (it lands in `bin/`). Windows notes: [08-windows.md](08-windows.md).

## Language servers (optional)

Ayaz starts them through your login shell (on Windows: from `PATH`), so whatever you have installed works. A missing server shows a hint in the status line.

| Language | Server |
|---|---|
| Go | `go install golang.org/x/tools/gopls@latest` |
| C/C++ (language pack, Settings → Languages) | `clangd` (Xcode Command Line Tools, or `clang` on Arch); a `compile_commands.json` gives it the real flags |
| TypeScript, JavaScript | `bun add -g typescript typescript-language-server` |
| HTML, CSS, JSON, YAML | `bun add -g vscode-langservers-extracted yaml-language-server` |
| Java (language pack, Settings → Languages) | `jdtls` (Homebrew or AUR) |
| C# (language pack, Settings → Languages) | `roslyn-language-server` (`dotnet tool install --global roslyn-language-server --prerelease`); debugging needs `netcoredbg` |
| Python (language pack, Settings → Languages) | `pyright-langserver` (`bun add -g pyright`) |
| Rust (language pack, Settings → Languages) | `rust-analyzer` |
| Lua (language pack, Settings → Languages) | `lua-language-server`, formatter `stylua` |
| TOML | `taplo` |
| Dockerfile | `docker-langserver` (`bun add -g dockerfile-language-server-nodejs`) |
| LaTeX, Typst (language packs, Settings → Languages) | `texlab`, `tinymist` |
| Vue (language pack, Settings → Languages) | `vue-language-server` (`bun add -g @vue/language-server`) |
| Svelte (language pack, Settings → Languages) | `svelteserver` (`bun add -g svelte-language-server`) |
| Elixir (language pack, Settings → Languages) | `elixir-ls` |
| Nim (language pack, Settings → Languages) | `nimlangserver` (`nimble install nimlangserver`) |
| Terraform (language pack, Settings → Languages) | `terraform-ls` |

Debugging needs the adapter for the language: `dlv` (Go), `debugpy` (Python, with the language pack), `lldb-dap` (C, C++, Rust, with their language packs), `netcoredbg` (C#, with the language pack).

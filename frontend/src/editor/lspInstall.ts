import { packInstall, packServerCommand } from "../lang/packs";
import { userServerCommand } from "../lang/registry";
import { settings, type Settings } from "../core/settings";
import { currentPlatform, type PlatformId } from "./platform";

export type PlatformMap = {
  darwin?: string;
  windows?: string;
  "linux-arch"?: string;
  "linux-debian"?: string;
  "linux-fedora"?: string;
  linux?: string;
  all?: string;
};

// How to get each server, for the message when it is missing, tailored to macOS, Windows, and Linux distros.
const INSTALL_TABLE: Record<string, PlatformMap> = {
  gopls: { all: "go install golang.org/x/tools/gopls@latest" },
  dlv: { all: "go install github.com/go-delve/delve/cmd/dlv@latest" },
  ts: { all: "npm i -g typescript-language-server typescript" },
  html: { all: "npm i -g vscode-langservers-extracted" },
  css: { all: "npm i -g vscode-langservers-extracted" },
  json: { all: "npm i -g vscode-langservers-extracted" },
  yaml: { all: "npm i -g yaml-language-server" },
  roslyn: { all: "dotnet tool install --global roslyn-language-server --prerelease" },
  netcoredbg: {
    darwin: "no official Apple Silicon build: build github.com/Samsung/netcoredbg from source and put netcoredbg in PATH",
    windows: "download netcoredbg from github.com/Samsung/netcoredbg/releases and put it in PATH",
    linux: "download netcoredbg from github.com/Samsung/netcoredbg/releases and put it in PATH",
  },
  "rust-analyzer": { all: "rustup component add rust-analyzer" },
  copilot: { all: "npm i -g @github/copilot-language-server" },
  dockerfile: { all: "npm i -g dockerfile-language-server-nodejs" },
  vue: { all: "npm i -g @vue/language-server" },
  svelte: { all: "npm i -g svelte-language-server" },
  nim: { all: "nimble install nimlangserver" },
  elixir: {
    darwin: "brew install elixir-ls",
    windows:
      "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases, keep the release files together, and create elixir-ls.bat next to language_server.bat that calls it, then put elixir-ls.bat on PATH",
    "linux-arch":
      "install elixir-ls from the AUR (for example yay -S elixir-ls), or use the release from github.com/elixir-lsp/elixir-ls/releases",
    linux: "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases and put language_server.sh on PATH as elixir-ls",
  },
  terraform: {
    darwin: "brew install hashicorp/tap/terraform-ls",
    windows: "winget install Hashicorp.TerraformLanguageServer",
    "linux-arch":
      "install terraform-ls from the AUR (for example yay -S terraform-ls), or install it from github.com/hashicorp/terraform-ls/releases",
    linux: "install terraform-ls from github.com/hashicorp/terraform-ls/releases",
  },

  tinymist: {
    darwin: "brew install tinymist",
    windows: "winget install tinymist",
    "linux-arch": "sudo pacman -S tinymist",
    "linux-fedora": "sudo dnf install tinymist",
    "linux-debian": "cargo install --locked tinymist, or brew install tinymist",
    linux: "cargo install --locked tinymist",
  },
  typst: {
    darwin: "brew install typst",
    windows: "winget install typst",
    "linux-arch": "sudo pacman -S typst",
    "linux-fedora": "sudo dnf install typst",
    "linux-debian": "sudo apt install typst",
    linux: "cargo install --locked typst-cli",
  },
  texlab: {
    darwin: "brew install texlab",
    windows: "winget install texlab",
    "linux-arch": "sudo pacman -S texlab",
    "linux-fedora": "sudo dnf install texlab",
    "linux-debian": "sudo apt install texlab",
    linux: "cargo install --locked --git https://github.com/latex-lsp/texlab.git",
  },
  tectonic: {
    darwin: "brew install tectonic",
    windows: "winget install tectonic",
    "linux-arch": "sudo pacman -S tectonic",
    "linux-fedora": "sudo dnf install tectonic",
    "linux-debian": "sudo apt install tectonic",
    linux: "cargo install --locked tectonic",
  },
  clangd: {
    darwin: "xcode-select --install, or brew install llvm",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S clang",
    "linux-fedora": "sudo dnf install clang-tools-extra",
    "linux-debian": "sudo apt install clangd",
    linux: "install clangd with your package manager",
  },
  shfmt: {
    darwin: "brew install shfmt",
    windows: "winget install mvdan.shfmt",
    "linux-arch": "sudo pacman -S shfmt",
    linux: "install shfmt with your package manager",
  },
  stylua: {
    darwin: "brew install stylua",
    windows: "scoop install stylua",
    "linux-arch": "sudo pacman -S stylua",
    linux: "cargo install stylua",
  },
  prettier: { all: "npm i -g prettier" },
  "clang-format": {
    darwin: "brew install clang-format",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S clang",
    linux: "install clang-format with your package manager",
  },
  jdtls: {
    darwin: "brew install jdtls",
    windows: "winget install EclipseAdoptium.Temurin.21.JDK or scoop install jdtls",
    "linux-arch": "sudo pacman -S jdtls",
    "linux-fedora": "sudo dnf install jdtls",
    "linux-debian": "sudo apt install jdtls",
    linux: "install jdtls with your package manager",
  },
  taplo: {
    darwin: "brew install taplo",
    windows: "winget install taplo",
    "linux-arch": "sudo pacman -S taplo-cli",
    "linux-fedora": "sudo dnf install taplo",
    "linux-debian": "cargo install taplo-cli --locked --features lsp",
    linux: "cargo install taplo-cli --locked --features lsp",
  },
  "lldb-dap": {
    darwin: "xcode-select --install or brew install llvm",
    windows: "winget install LLVM.LLVM",
    "linux-arch": "sudo pacman -S lldb",
    "linux-fedora": "sudo dnf install lldb",
    "linux-debian": "sudo apt install lldb",
    linux: "install lldb with your package manager",
  },
  marksman: {
    darwin: "brew install marksman",
    windows: "scoop install marksman",
    "linux-arch": "sudo pacman -S marksman",
    linux: "brew install marksman, or download it from github.com/artempyanykh/marksman/releases",
  },
  "lua-language-server": {
    darwin: "brew install lua-language-server",
    windows: "winget install sumneko.lua or scoop install lua-language-server",
    "linux-arch": "sudo pacman -S lua-language-server",
    "linux-fedora": "sudo dnf install lua-language-server",
    "linux-debian": "sudo apt install lua-language-server, or brew install lua-language-server",
    linux: "install lua-language-server with your package manager",
  },
  harper: {
    darwin: "brew install harper",
    windows: "cargo install harper-ls",
    "linux-arch": "sudo pacman -S harper",
    linux: "cargo install harper-ls",
  },
  "harper-ls": {
    darwin: "brew install harper",
    windows: "cargo install harper-ls",
    "linux-arch": "sudo pacman -S harper",
    linux: "cargo install harper-ls",
  },
};

// The executable the built-in command starts, where the server name is not the binary (app/lsp.go has the commands).
const DEFAULT_BIN: Record<string, string> = {
  ts: "typescript-language-server",
  html: "vscode-html-language-server",
  css: "vscode-css-language-server",
  json: "vscode-json-language-server",
  roslyn: "roslyn-language-server",
  yaml: "yaml-language-server",
  dockerfile: "docker-langserver",
  vue: "vue-language-server",
  svelte: "svelteserver",
  elixir: "elixir-ls",
  nim: "nimlangserver",
  terraform: "terraform-ls",
  harper: "harper-ls",
  copilot: "copilot-language-server",
};

// An npm-registry server, installed with the manager from settings.json. A distro's npm keeps its global folder for root,
// and the install terminal runs one command: no password prompt, only EACCES. So npm and pnpm go to ~/.local, which is
// on the servers' PATH. pnpm insists that folder is on PATH, also after a login profile reset it; "=~" would not expand.
export function forPlatform(cmd: string, platform: PlatformId, pm: Settings["packageManager"]): string {
  const pkgs = /^npm i -g (.+)$/.exec(cmd)?.[1];
  if (!pkgs) {
    return cmd;
  }
  // shortcut: Windows gets the plain global install, untested; pnpm may want "pnpm setup" there first
  if (pm === "bun" || platform === "windows") {
    return pm === "npm" ? cmd : `${pm} add -g ${pkgs}`;
  }
  if (pm === "npm") {
    return `npm i -g --prefix ~/.local ${pkgs}`;
  }
  // it imports a package it does not declare: with pnpm's strict node_modules it installs, then dies on start
  const linker = pkgs === "yaml-language-server" ? "--config.node-linker=hoisted " : "";
  return `env PATH="$HOME/.local/bin:$PATH" pnpm add -g --config.global-bin-dir="$HOME/.local/bin" ${linker}${pkgs}`;
}

// An installed language pack's entry wins over the table; its commands were shown before it was installed.
const entryFor = (program: string): PlatformMap | undefined =>
  packInstall(program) ?? (Object.prototype.hasOwnProperty.call(INSTALL_TABLE, program) ? INSTALL_TABLE[program] : undefined);

export function installHint(
  server: string,
  platform: PlatformId = currentPlatform(),
  pm: Settings["packageManager"] = settings().packageManager,
): string {
  const cmd = userServerCommand(server)?.trim().split(/\s+/)[0];
  const entry = entryFor(server);
  const bin = packServerCommand(server)?.trim().split(/\s+/)[0] ?? DEFAULT_BIN[server] ?? server;
  // A configured command that points at another executable wins: installing the default server would not fix it.
  // Arguments alone ("gopls -remote=auto") keep the install hint, and a server without one still names the command.
  if (cmd && (cmd !== bin || !entry)) {
    return `${cmd} not found in PATH`;
  }
  if (!entry) {
    return "";
  }
  if (entry.all) {
    return forPlatform(entry.all, platform, pm);
  }
  if (entry[platform]) {
    return entry[platform]!;
  }
  if (platform.startsWith("linux-") && entry.linux) {
    return entry.linux;
  }
  return entry.linux ?? entry.darwin ?? entry.windows ?? "";
}

// The programs whose entry in INSTALL_TABLE is one command that installs the server, run as it stands in a terminal.
// Everything else there is advice to read (brew, winget, "download … and put it in PATH") and gets no button.
const INSTALL_TOOLS = new Set(["go", "npm", "pnpm", "bun", "dotnet", "rustup", "nimble"]);

// Every server the table knows, for the test that says which of them get a button.
export const installableServers = () => Object.keys(INSTALL_TABLE);

// What the "Install" button runs: the program (to check it is there first) and the command. Only from the table in this
// file or a confirmed language pack, never from settings; null when the entry is advice, or settings.json runs another executable.
export function installCommand(server: string): { tool: string; cmd: string } | null {
  const entry = entryFor(server);
  const cmd = entry?.all && forPlatform(entry.all, currentPlatform(), settings().packageManager);
  // "env PATH=… pnpm": the program to look for is pnpm
  const tool = cmd?.startsWith('env PATH="$HOME/.local/bin:$PATH" pnpm ') ? "pnpm" : cmd?.split(/\s+/)[0];
  if (!cmd || !tool || !INSTALL_TOOLS.has(tool) || installHint(server) !== cmd) {
    return null;
  }
  return { tool, cmd };
}

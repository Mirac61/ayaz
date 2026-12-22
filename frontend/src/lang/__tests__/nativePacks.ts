// The Rust, C/C++, Java, C#, Vue, Svelte, Elixir, Nim and Terraform packs of the catalogue, for tests that need these languages switched on.
import type { LanguagePack } from "../packs";

const lldb = { darwin: "xcode-select --install or brew install llvm", "linux-debian": "sudo apt install lldb" };

export const RUST_PACK: LanguagePack = {
  id: "rust",
  problem: "",
  extensions: ["rs"],
  languageId: "rust",
  server: "rust-analyzer",
  serverCommand: "rust-analyzer",
  formatter: "",
  debugger: "lldb",
  tests: "",
  install: { "rust-analyzer": { all: "rustup component add rust-analyzer" }, "lldb-dap": lldb },
};

export const CPP_PACK: LanguagePack = {
  id: "cpp",
  problem: "",
  extensions: ["c", "h", "cc", "cpp", "cxx", "hh", "hpp", "hxx"],
  languageId: "cpp",
  languageIds: { c: "c", h: "c" },
  server: "clangd",
  serverCommand: "clangd",
  formatter: "clang-format --assume-filename=${file}",
  debugger: "lldb",
  tests: "",
  install: {
    clangd: {
      darwin: "xcode-select --install, or brew install llvm",
      windows: "winget install LLVM.LLVM",
      "linux-arch": "sudo pacman -S clang",
      "linux-fedora": "sudo dnf install clang-tools-extra",
      "linux-debian": "sudo apt install clangd",
      linux: "install clangd with your package manager",
    },
    "clang-format": { darwin: "brew install clang-format" },
    "lldb-dap": lldb,
  },
};

export const JAVA_PACK: LanguagePack = {
  id: "java",
  problem: "",
  extensions: ["java"],
  languageId: "java",
  server: "jdtls",
  serverCommand: "jdtls",
  formatter: "",
  debugger: "",
  tests: "",
  install: { jdtls: { darwin: "brew install jdtls" } },
};

export const CSHARP_PACK: LanguagePack = {
  id: "csharp",
  problem: "",
  extensions: ["cs"],
  languageId: "csharp",
  server: "roslyn",
  serverCommand: "roslyn-language-server --stdio --autoLoadProjects",
  formatter: "",
  debugger: "coreclr",
  tests: "",
  install: {
    roslyn: { all: "dotnet tool install --global roslyn-language-server --prerelease" },
    netcoredbg: { linux: "download netcoredbg from github.com/Samsung/netcoredbg/releases and put it in PATH" },
  },
};

export const VUE_PACK: LanguagePack = {
  id: "vue",
  problem: "",
  extensions: ["vue"],
  languageId: "vue",
  server: "vue",
  serverCommand: "vue-language-server --stdio",
  formatter: "",
  debugger: "",
  tests: "",
  install: {
    vue: {
      all: "npm i -g @vue/language-server",
    },
  },
};

export const SVELTE_PACK: LanguagePack = {
  id: "svelte",
  problem: "",
  extensions: ["svelte"],
  languageId: "svelte",
  server: "svelte",
  serverCommand: "svelteserver --stdio",
  formatter: "",
  debugger: "",
  tests: "",
  install: {
    svelte: {
      all: "npm i -g svelte-language-server",
    },
  },
};

export const ELIXIR_PACK: LanguagePack = {
  id: "elixir",
  problem: "",
  extensions: ["ex", "exs"],
  languageId: "elixir",
  server: "elixir",
  serverCommand: "elixir-ls",
  formatter: "",
  debugger: "",
  tests: "",
  install: {
    elixir: {
      darwin: "brew install elixir-ls",
      windows:
        "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases, keep the release files together, and create elixir-ls.bat next to language_server.bat that calls it, then put elixir-ls.bat on PATH",
      "linux-arch":
        "install elixir-ls from the AUR (for example yay -S elixir-ls), or use the release from github.com/elixir-lsp/elixir-ls/releases",
      linux: "download elixir-ls from github.com/elixir-lsp/elixir-ls/releases and put language_server.sh on PATH as elixir-ls",
    },
  },
};

export const NIM_PACK: LanguagePack = {
  id: "nim",
  problem: "",
  extensions: ["nim", "nims", "nimble"],
  languageId: "nim",
  server: "nim",
  serverCommand: "nimlangserver",
  formatter: "",
  debugger: "",
  tests: "",
  install: {
    nim: {
      all: "nimble install nimlangserver",
    },
  },
};

export const TERRAFORM_PACK: LanguagePack = {
  id: "terraform",
  problem: "",
  extensions: ["tf", "tfvars"],
  languageId: "terraform",
  languageIds: {
    tfvars: "terraform-vars",
  },
  server: "terraform",
  serverCommand: "terraform-ls serve",
  formatter: "",
  debugger: "",
  tests: "",
  install: {
    terraform: {
      darwin: "brew install hashicorp/tap/terraform-ls",
      windows: "winget install Hashicorp.TerraformLanguageServer",
      "linux-arch":
        "install terraform-ls from the AUR (for example yay -S terraform-ls), or install it from github.com/hashicorp/terraform-ls/releases",
      linux: "install terraform-ls from github.com/hashicorp/terraform-ls/releases",
    },
  },
};

export const NATIVE_PACKS = [
  RUST_PACK,
  CPP_PACK,
  JAVA_PACK,
  CSHARP_PACK,
  VUE_PACK,
  SVELTE_PACK,
  ELIXIR_PACK,
  NIM_PACK,
  TERRAFORM_PACK,
];

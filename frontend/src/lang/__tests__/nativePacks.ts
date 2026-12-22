// The Rust, C/C++, Java and C# packs of the catalogue, for tests that need these languages switched on.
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

export const NATIVE_PACKS = [RUST_PACK, CPP_PACK, JAVA_PACK, CSHARP_PACK];

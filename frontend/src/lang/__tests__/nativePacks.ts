// The Rust and C/C++ packs of the catalogue, for tests that need these languages switched on.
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

export const NATIVE_PACKS = [RUST_PACK, CPP_PACK];

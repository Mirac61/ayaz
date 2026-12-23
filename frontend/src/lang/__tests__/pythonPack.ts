// The Python pack of the catalogue, for tests that need Python switched on.
import type { LanguagePack } from "../packs";

export const PYTHON_PACK: LanguagePack = {
  id: "python",
  problem: "",
  extensions: ["py", "pyi", "pyw"],
  languageId: "python",
  server: "pyright",
  serverCommand: "pyright-langserver --stdio",
  formatter: "ruff format --stdin-filename ${file} -",
  debugger: "python",
  tests: "py",
  install: {
    pyright: { all: "npm i -g pyright" },
    debugpy: { all: "pip install debugpy" },
    ruff: { darwin: "brew install ruff", linux: "pipx install ruff" },
  },
};

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEFAULTS, fileSettings, parseSettings } from "../../core/settings";
import { adapterFor } from "../../core/tests";
import { installHint } from "../../editor/lspInstall";
import { offerPack } from "../../shell/packHint";
import { changedPacks, setLanguagePacks } from "../packs";
import { languageIdFor, serverFor, setUserServers } from "../registry";
import { PYTHON_PACK } from "./pythonPack";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});
afterEach(() => {
  setLanguagePacks([]);
  setUserServers({});
  vi.unstubAllGlobals();
});

test("without the pack Python has no server, formatter, tests or install hint", () => {
  expect(serverFor("a.py")).toBeUndefined();
  expect(languageIdFor("a.py")).toBe("python");
  expect(fileSettings("a.py", DEFAULTS).formatter).toBeUndefined();
  expect(adapterFor("test_a.py")).toBeNull();
  expect(installHint("pyright", "linux", "npm")).toBe("");
});

test("a server from settings.json works without the pack", () => {
  setUserServers({ mine: { command: "mine --stdio", extensions: ["py"], languageId: "python" } });
  expect(serverFor("a.py")).toEqual(["python", "mine"]);
});

test("a broken pack switches nothing on", () => {
  setLanguagePacks([{ ...PYTHON_PACK, problem: "unknown field" }]);
  expect(serverFor("a.py")).toBeUndefined();
  expect(adapterFor("test_a.py")).toBeNull();
});

test("formatter order: the language's own, then the pack's, then the global one", () => {
  setLanguagePacks([PYTHON_PACK]);
  expect(fileSettings("a.py", DEFAULTS).formatter).toBe(PYTHON_PACK.formatter);
  const global = parseSettings('{"formatter": "global"}');
  expect(fileSettings("a.py", global).formatter).toBe(PYTHON_PACK.formatter);
  expect(fileSettings("a.ts", global).formatter).toBe("global");
  const own = parseSettings('{"formatter": "global", "languages": {"py": {"formatter": "mine"}}}');
  expect(fileSettings("a.py", own).formatter).toBe("mine");
});

test("changedPacks lists what was installed, removed or updated", () => {
  const next = { ...PYTHON_PACK, serverCommand: "other" };
  expect(changedPacks([], [PYTHON_PACK])).toEqual([PYTHON_PACK]);
  expect(changedPacks([PYTHON_PACK], [])).toEqual([PYTHON_PACK]);
  expect(changedPacks([PYTHON_PACK], [next])).toEqual([PYTHON_PACK, next]);
  expect(changedPacks([PYTHON_PACK], [PYTHON_PACK])).toEqual([]);
});

test("the hint shows once per device, only for a Python file without the pack", () => {
  const warn = vi.fn();
  const open = vi.fn();
  offerPack("main.go", { warn }, open);
  setLanguagePacks([PYTHON_PACK]);
  offerPack("a.py", { warn }, open);
  expect(warn).not.toHaveBeenCalled();
  setLanguagePacks([]);
  offerPack("a.py", { warn }, open);
  offerPack("b.py", { warn }, open);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mock.calls[0]![2].run();
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith("python"); // the marketplace filters on it
});

test("without their packs Rust and C/C++ have no formatter or install hint", () => {
  for (const f of ["a.rs", "a.c", "a.h", "a.cpp"]) {
    expect(fileSettings(f, DEFAULTS).formatter, f).toBeUndefined();
  }
  expect(installHint("clangd", "linux", "npm")).toBe("");
  expect(installHint("rust-analyzer", "linux", "npm")).toBe("");
});

test("without their packs Java and C# have no server or install hint", () => {
  for (const f of ["A.java", "Program.cs"]) {
    expect(serverFor(f), f).toBeUndefined();
  }
  expect([languageIdFor("A.java"), languageIdFor("Program.cs")]).toEqual(["java", "csharp"]);
  for (const program of ["jdtls", "roslyn", "netcoredbg"]) {
    expect(installHint(program, "linux", "npm"), program).toBe("");
  }
});

test("without their packs the editor languages have no server or install hint", () => {
  for (const f of ["App.vue", "App.svelte", "a.ex", "a.exs", "a.nim", "a.nims", "a.nimble", "a.tf", "a.tfvars", "a.hcl"]) {
    expect(serverFor(f), f).toBeUndefined();
  }
  expect([languageIdFor("main.tf"), languageIdFor("a.tfvars")]).toEqual(["terraform", "terraform-vars"]);
  for (const program of ["vue", "svelte", "elixir", "nim", "terraform"]) {
    expect(installHint(program, "linux", "npm"), program).toBe("");
  }
});

test("without their packs Lua, Typst and LaTeX have no server, formatter or install hint", () => {
  for (const f of ["init.lua", "a.typ", "a.tex"]) {
    expect(serverFor(f), f).toBeUndefined();
    expect(fileSettings(f, DEFAULTS).formatter, f).toBeUndefined();
  }
  expect([languageIdFor("init.lua"), languageIdFor("a.typ"), languageIdFor("a.tex")]).toEqual(["lua", "typst", "latex"]);
  for (const program of ["lua-language-server", "stylua", "tinymist", "texlab"]) {
    expect(installHint(program, "linux", "npm"), program).toBe("");
  }
});

test("the hint comes once per pack and names what that pack brings", () => {
  const warn = vi.fn();
  for (const f of [
    "a.rs",
    "b.rs",
    "a.h",
    "b.cpp",
    "a.py",
    "A.java",
    "P.cs",
    "a.vue",
    "a.svelte",
    "a.exs",
    "a.nimble",
    "a.tfvars",
    "a.tf",
    "a.hcl",
    "a.lua",
    "a.typ",
    "a.tex",
  ]) {
    offerPack(f, { warn }, () => {});
  }
  expect(warn.mock.calls.map((c) => c[0])).toEqual([
    "Rust is now a language pack. Without it there are colors only: no language server or debugger.",
    "C/C++ is now a language pack. Without it there are colors only: no language server, formatter or debugger.",
    "Python is now a language pack. Without it there are colors only: no language server, formatter, debugger or tests.",
    "Java is now a language pack. Without it there are colors only: no language server.",
    "C# is now a language pack. Without it there are colors only: no language server or debugger.",
    "Vue is now a language pack. Without it there are colors only: no language server.",
    "Svelte is now a language pack. Without it there are colors only: no language server.",
    "Elixir is now a language pack. Without it there are colors only: no language server.",
    "Nim is now a language pack. Without it there are colors only: no language server.",
    "Terraform is now a language pack. Without it there are colors only: no language server.",
    "Lua is now a language pack. Without it there are colors only: no language server or formatter.",
    "Typst is now a language pack. Without it there are colors only: no language server.",
    "LaTeX is now a language pack. Without it there are colors only: no language server.",
  ]);
});

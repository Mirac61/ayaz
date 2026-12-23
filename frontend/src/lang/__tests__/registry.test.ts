import { LanguageDescription } from "@codemirror/language";
import { pythonLanguage } from "@codemirror/lang-python";
import { rustLanguage } from "@codemirror/lang-rust";
import { expect, test } from "vitest";
import { legacyLanguages } from "../legacy";
import { codeLanguages, curatedKeys, loadLanguage, serverFor, setUserServers, userServerCommand } from "../registry";
import { setLanguagePacks } from "../packs";
import { NATIVE_PACKS } from "./nativePacks";
import { PYTHON_PACK } from "../__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);

test("every listed extension loads a parser that parses a line", async () => {
  const files = [
    "a.py",
    "a.rs",
    "a.yaml",
    "a.yml",
    "a.toml",
    "a.sh",
    "a.zsh",
    "a.sql",
    "a.xml",
    "a.php",
    "a.lua",
    "Dockerfile",
    "a.typ",
    "a.tex",
    "a.cs",
    "a.axaml",
    "a.csproj",
    "a.cshtml",
    "a.razor",
    "a.vue",
    "a.svelte",
    "a.ex",
    "a.exs",
    "a.nim",
    "a.nims",
    "a.nimble",
    "a.tf",
    "a.tfvars",
    "a.hcl",
    "a.zig",
    "a.zon",
    "a.gleam",
  ];
  for (const f of files) {
    const lang = await loadLanguage(f);
    expect(lang, f).not.toBeNull();
    expect(lang!.language.parser.parse("x = 1\n").length, f).toBe(6);
  }
});

test("typst: headings, code, math and comments get their own tokens", async () => {
  const tree = (await loadLanguage("a.typ"))!.language.parser.parse("= Title\n#let x = 1 // note\n$ a + b $\n");
  const seen = new Set<string>();
  tree.iterate({ enter: (n) => void seen.add(n.name) });
  expect(seen.has("heading")).toBe(true);
  expect(seen.has("keyword")).toBe(true);
  expect(seen.has("comment")).toBe(true);
  expect(seen.has("atom")).toBe(true);
});

test("language servers for the new languages", () => {
  expect(serverFor("a.py")).toEqual(["python", "pyright"]);
  expect(serverFor("a.pyi")).toEqual(["python", "pyright"]);
  expect(serverFor("src/main.rs")).toEqual(["rust", "rust-analyzer"]);
  expect(serverFor("ci.yml")).toEqual(["yaml", "yaml"]);
  expect(serverFor("config.yaml")).toEqual(["yaml", "yaml"]);
  expect(serverFor("Cargo.toml")).toEqual(["toml", "taplo"]);
  expect(serverFor("init.lua")).toEqual(["lua", "lua-language-server"]);
  expect(serverFor("Dockerfile")).toEqual(["dockerfile", "dockerfile"]);
  expect(serverFor("Dockerfile.dev")).toEqual(["dockerfile", "dockerfile"]);
  expect(serverFor("Containerfile")).toEqual(["dockerfile", "dockerfile"]);
  expect(serverFor("a.typ")?.[1]).toBe("tinymist");
  expect(serverFor("a.tex")?.[1]).toBe("texlab");
  expect(serverFor("a.cxx")).toEqual(["cpp", "clangd"]);
  expect(serverFor("a.hxx")).toEqual(["cpp", "clangd"]);
  expect(serverFor("a.hh")).toEqual(["cpp", "clangd"]);
  expect(serverFor("a.sh")).toBeUndefined();
  expect(serverFor("src/App/Program.cs")).toEqual(["csharp", "roslyn"]);
  for (const f of ["a.axaml", "a.csproj", "a.cshtml", "a.razor"]) {
    expect(serverFor(f), f).toBeUndefined();
  }
  expect(serverFor("a.html")).toEqual(["html", "html"]);
});

test("language servers for Vue, Svelte, Elixir, Nim and Terraform", () => {
  expect(serverFor("App.vue")).toEqual(["vue", "vue"]);
  expect(serverFor("App.svelte")).toEqual(["svelte", "svelte"]);
  expect(serverFor("lib/a.ex")).toEqual(["elixir", "elixir"]);
  expect(serverFor("test/a_test.exs")).toEqual(["elixir", "elixir"]);
  expect(serverFor("src/a.nim")).toEqual(["nim", "nim"]);
  expect(serverFor("config.nims")).toEqual(["nim", "nim"]);
  expect(serverFor("a.nimble")).toEqual(["nim", "nim"]);
  expect(serverFor("main.tf")).toEqual(["terraform", "terraform"]);
  expect(serverFor("a.tfvars")).toEqual(["terraform-vars", "terraform"]);
  expect(serverFor("a.hcl")).toBeUndefined();
});

test("nim: keywords, definition names, types and comments get their own tokens", async () => {
  const tree = (await loadLanguage("a.nim"))!.language.parser.parse("proc f(x: int): int = # note\n  1\n");
  const seen = new Set<string>();
  tree.iterate({ enter: (n) => void seen.add(n.name) });
  for (const name of ["keyword", "variableName.definition", "typeName", "comment", "number"]) {
    expect(seen.has(name), name).toBe(true);
  }
});

test("the new languages parse a real snippet without error nodes", async () => {
  const samples: Record<string, string> = {
    "a.vue": "<template><p>x</p></template>\n",
    "a.svelte": "<script>let x = 1;</script>\n<p>{x}</p>\n",
    "a.ex": "defmodule A do\n  def f, do: 1\nend\n",
    "a.nim": "proc f(x: int): int =\n  x + 1\n",
    "a.tf": 'resource "null_resource" "a" {\n  count = 1\n}\n',
  };
  for (const [f, text] of Object.entries(samples)) {
    const tree = (await loadLanguage(f))!.language.parser.parse(text);
    const bad: number[] = [];
    tree.iterate({
      enter: (n) => {
        if (n.name === "⚠") {
          bad.push(n.from);
        }
      },
    });
    expect(bad, `${f}: error nodes`).toEqual([]);
  }
});

test("a file without an extension is found by its name", async () => {
  expect(await loadLanguage("build/Dockerfile")).not.toBeNull();
  expect(await loadLanguage("build/Dockerfile.dev")).not.toBeNull();
  expect(await loadLanguage("Containerfile")).not.toBeNull();
  expect(await loadLanguage("Makefile")).toBeNull();
});

test("every legacy fallback language loads through its first extension or filename", async () => {
  for (const { name, keys } of legacyLanguages) {
    const first = keys[0];
    const path = first.includes(".") || first.endsWith("file") ? first : `x.${first}`;
    const lang = await loadLanguage(path);
    expect(lang, `${name} (${path})`).not.toBeNull();
    expect(lang!.language.parser.parse("x = 1\n").length, `${name} (${path})`).toBe(6);
  }
});

test("concrete legacy fallback extensions and filenames load without LSP", async () => {
  const files = [
    "a.rb",
    "a.kt",
    "a.swift",
    "a.hs",
    "a.erl",
    "a.clj",
    "a.pl",
    "a.ps1",
    "a.proto",
    "a.ml",
    "Gemfile",
    "Rakefile",
    "CMakeLists.txt",
    "a.cmake",
  ];
  for (const f of files) {
    const lang = await loadLanguage(f);
    expect(lang, f).not.toBeNull();
    expect(lang!.language.parser.parse("x = 1\n").length, f).toBe(6);
  }
  expect(serverFor("a.rb")).toBeUndefined();
  expect(serverFor("a.go")).toEqual(["go", "gopls"]);
  expect(await loadLanguage("a.unknownext")).toBeNull();
});

test("curated rows win over legacyLanguages, with no overlaps, duplicates, or cs/csx", async () => {
  expect((await loadLanguage("a.rs"))!.language).toBe(rustLanguage);
  expect((await loadLanguage("a.py"))!.language).toBe(pythonLanguage);

  const seen = new Set<string>();
  for (const { keys } of legacyLanguages) {
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k).toBe(k.toLowerCase());
      expect(seen.has(k), `duplicate key ${k}`).toBe(false);
      seen.add(k);
      expect(curatedKeys, `curated key ${k}`).not.toContain(k);
    }
  }
  expect(seen.has("rs")).toBe(false);
  expect(seen.has("py")).toBe(false);
  expect(seen.has("go")).toBe(false);
  expect(seen.has("cs")).toBe(false);
  expect(seen.has("csx")).toBe(false);
});

test("codeLanguages finds fallback names and extensions as Markdown fence aliases", () => {
  const find = (n: string) => LanguageDescription.matchLanguageName(codeLanguages, n, true);
  for (const alias of ["ruby", "rb", "kotlin", "kt", "haskell"]) {
    expect(find(alias), alias).not.toBeNull();
  }
  expect(find("ruby")).toBe(find("rb"));
  expect(find("kotlin")).toBe(find("kt"));
  expect(find("csharp")).not.toBeNull();
  expect(find("c#")).toBe(find("csharp"));
});

test("setUserServers adds new extensions, defaults languageId, overrides built-ins, and resets cleanly", () => {
  try {
    setUserServers({ zls: { command: "zls", extensions: ["zig"] } });
    expect(serverFor("a.zig")).toEqual(["zig", "zls"]);

    setUserServers({ zls: { command: "zls", extensions: ["zig"], languageId: "zigzag" } });
    expect(serverFor("a.zig")).toEqual(["zigzag", "zls"]);

    setUserServers({ "gopls-x": { command: "gopls -v", extensions: ["go"] } });
    expect(serverFor("a.go")).toEqual(["go", "gopls-x"]);
  } finally {
    setUserServers({});
  }
  expect(serverFor("a.zig")).toBeUndefined();
  expect(serverFor("a.go")).toEqual(["go", "gopls"]);
  expect(serverFor("a.constructor")).toBeUndefined();
  expect(userServerCommand("toString")).toBeUndefined();
});

test("names of Object.prototype members are no languages", async () => {
  for (const p of ["a.toString", "constructor", "x/valueOf", "a.hasOwnProperty", "__proto__"]) {
    await expect(loadLanguage(p)).resolves.toBeNull();
    expect(serverFor(p)).toBeUndefined();
  }
});

test("without their packs Rust and C/C++ have no server", () => {
  setLanguagePacks([]);
  for (const f of ["a.rs", "a.c", "a.h", "a.cpp"]) {
    expect(serverFor(f), f).toBeUndefined();
  }
  setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);
});

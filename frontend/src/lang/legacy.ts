import { LanguageSupport, StreamLanguage, type StreamParser } from "@codemirror/language";

export type Loader = () => Promise<LanguageSupport>;

export const legacy =
  <S>(mode: () => Promise<StreamParser<S>>): Loader =>
  async () =>
    new LanguageSupport(StreamLanguage.define(await mode()));

// shortcut: highlighting only, no LSP, no indent rules; a language that needs more gets a curated row in registry.ts
export const legacyLanguages: { name: string; keys: string[]; load: Loader }[] = [
  {
    name: "zig",
    keys: ["zig", "zon"],
    load: legacy(() => import("./streams").then((m) => m.zig)),
  },
  {
    name: "gleam",
    keys: ["gleam"],
    load: legacy(() => import("./streams").then((m) => m.gleam)),
  },
  {
    name: "ruby",
    keys: ["rb", "gemspec", "rake", "gemfile", "rakefile"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/ruby").then((m) => m.ruby)),
  },
  {
    name: "swift",
    keys: ["swift"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/swift").then((m) => m.swift)),
  },
  {
    name: "kotlin",
    keys: ["kt", "kts"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/clike").then((m) => m.kotlin)),
  },
  {
    name: "scala",
    keys: ["scala", "sc"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/clike").then((m) => m.scala)),
  },
  {
    name: "dart",
    keys: ["dart"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/clike").then((m) => m.dart)),
  },
  {
    name: "groovy",
    keys: ["groovy", "gradle"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/groovy").then((m) => m.groovy)),
  },
  {
    name: "haskell",
    keys: ["hs", "lhs"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/haskell").then((m) => m.haskell)),
  },
  {
    name: "erlang",
    keys: ["erl", "hrl"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/erlang").then((m) => m.erlang)),
  },
  {
    name: "clojure",
    keys: ["clj", "cljs", "cljc", "edn"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/clojure").then((m) => m.clojure)),
  },
  {
    name: "commonlisp",
    keys: ["lisp", "cl", "el"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/commonlisp").then((m) => m.commonLisp)),
  },
  {
    name: "scheme",
    keys: ["scm", "ss", "rkt"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/scheme").then((m) => m.scheme)),
  },
  {
    name: "r",
    keys: ["r"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/r").then((m) => m.r)),
  },
  {
    name: "julia",
    keys: ["jl"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/julia").then((m) => m.julia)),
  },
  {
    name: "perl",
    keys: ["pl", "pm"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/perl").then((m) => m.perl)),
  },
  {
    name: "powershell",
    keys: ["ps1", "psm1", "psd1"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/powershell").then((m) => m.powerShell)),
  },
  {
    name: "cmake",
    keys: ["cmake", "cmakelists.txt"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/cmake").then((m) => m.cmake)),
  },
  {
    name: "nginx",
    keys: ["nginx", "nginx.conf"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/nginx").then((m) => m.nginx)),
  },
  {
    name: "ini",
    keys: ["ini", "properties", "cfg"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/properties").then((m) => m.properties)),
  },
  {
    name: "protobuf",
    keys: ["proto"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/protobuf").then((m) => m.protobuf)),
  },
  {
    name: "diff",
    keys: ["diff", "patch"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/diff").then((m) => m.diff)),
  },
  {
    name: "ocaml",
    keys: ["ml", "mli"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/mllike").then((m) => m.oCaml)),
  },
  {
    name: "fsharp",
    keys: ["fs", "fsi", "fsx"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/mllike").then((m) => m.fSharp)),
  },
  {
    name: "elm",
    keys: ["elm"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/elm").then((m) => m.elm)),
  },
  {
    name: "d",
    keys: ["d"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/d").then((m) => m.d)),
  },
  {
    name: "pascal",
    keys: ["pas", "dpr"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/pascal").then((m) => m.pascal)),
  },
  {
    name: "fortran",
    keys: ["f90", "f95", "f03", "f08", "f", "for"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/fortran").then((m) => m.fortran)),
  },
  {
    name: "vhdl",
    keys: ["vhd", "vhdl"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/vhdl").then((m) => m.vhdl)),
  },
  {
    name: "verilog",
    keys: ["v", "sv", "svh"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/verilog").then((m) => m.verilog)),
  },
  {
    name: "tcl",
    keys: ["tcl"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/tcl").then((m) => m.tcl)),
  },
  {
    name: "crystal",
    keys: ["cr"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/crystal").then((m) => m.crystal)),
  },
  {
    name: "coffeescript",
    keys: ["coffee"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/coffeescript").then((m) => m.coffeeScript)),
  },
  {
    name: "vb",
    keys: ["vb", "bas"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/vb").then((m) => m.vb)),
  },
  {
    name: "cobol",
    keys: ["cob", "cbl"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/cobol").then((m) => m.cobol)),
  },
  {
    name: "gherkin",
    keys: ["feature"],
    load: legacy(() => import("@codemirror/legacy-modes/mode/gherkin").then((m) => m.gherkin)),
  },
];

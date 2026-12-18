import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { elixir } from "codemirror-lang-elixir";
import { svelte } from "codemirror-lang-svelte";
import { crumbs, partPath, pathParts, scopeName } from "../breadcrumb";

test("scopeName: the name out of the first line of a scope", () => {
  const cases: [string, string][] = [
    ["func (s *Server) Start(ctx context.Context) error", "Start"],
    ["func Map[T any](x []T) []T", "Map"],
    ["type Server struct", "Server"],
    ["export class Foo extends Bar", "Foo"],
    ["export default async function run(a, b)", "run"],
    ["static void *worker(void *arg)", "worker"],
    ["public void close() throws IOException", "close"],
    ["interface Reader", "Reader"],
    ["public abstract class Shape", "Shape"],
    ["async load(id: string)", "load"],
    ["struct foo *make_foo(void)", "make_foo"],
    ["static struct foo *f(void)", "f"],
    ["enum color get_color(void)", "get_color"],
    ["function identity<T>(x: T)", "identity"],
    ["map<U>(f: (x: T) => U)", "map"],
    ["func Größe()", "Größe"],
    ["type ( Foo struct", "Foo"],
    ["type (\n  Foo struct", "Foo"],
    // no name to find: cut to 24 characters
    ["some unusual line with no parenthesis at all", "some unusual line with n…"],
    ["short", "short"],
  ];
  for (const [line, want] of cases) {
    expect(scopeName(line), line).toBe(want);
  }
});

test("pathParts: the parts of a path, none for a virtual buffer or no path", () => {
  expect(pathParts("a/b/c.go")).toEqual(["a", "b", "c.go"]);
  expect(pathParts("/etc/hosts")).toEqual(["etc", "hosts"]);
  expect(pathParts("docs://x.md")).toEqual([]);
  expect(pathParts("head://a.go")).toEqual([]);
  expect(pathParts("debug://output")).toEqual([]);
  expect(pathParts("")).toEqual([]);
});

// "|" marks the cursor.
function at(lang: unknown, src: string) {
  const pos = src.indexOf("|");
  const state = EditorState.create({ doc: src.slice(0, pos) + src.slice(pos + 1), extensions: [lang as never] });
  return { state, pos };
}

test("crumbs: the classes and functions around the cursor, outermost first, with their start", () => {
  const ts = at(javascript({ typescript: true }), "class A { m() { return| 1 } }");
  expect(crumbs(ts.state, ts.pos)).toEqual([
    { name: "A", at: 0 },
    { name: "m", at: 10 },
  ]);
  const g = at(go(), "package p\n\nfunc (s *S) Run() {\n\tuse(|1)\n}\n");
  expect(crumbs(g.state, g.pos).map((c) => c.name)).toEqual(["Run"]);
});

test("crumbs: none outside of every scope, and an anonymous function doesn't count", () => {
  const out = at(go(), "package p\n\nvar |x = 1\n");
  expect(crumbs(out.state, out.pos)).toEqual([]);
  const anon = at(javascript(), "const f = () => { return| 1 }");
  expect(crumbs(anon.state, anon.pos)).toEqual([]);
});

test("crumbs: decorators, annotations, generics and grouped types", () => {
  const dec = at(
    javascript({ typescript: true }),
    '@Component({ selector: "app" })\nexport class Foo {\n  @HostListener("click")\n  onClick() {\n    return| 1;\n  }\n}',
  );
  expect(crumbs(dec.state, dec.pos).map((c) => c.name)).toEqual(["Foo", "onClick"]);

  const gen = at(javascript({ typescript: true }), "function identity<T>(x: T) {\n  return| x;\n}");
  expect(crumbs(gen.state, gen.pos).map((c) => c.name)).toEqual(["identity"]);

  const grouped = at(go(), "package p\n\ntype (\n  Foo struct {\n    x| int\n  }\n)\n");
  expect(crumbs(grouped.state, grouped.pos).map((c) => c.name)).toEqual(["Foo"]);
});

test("scopeName: parentheses inside type parameters, nested decorator arguments", () => {
  expect(scopeName("function foo<T extends (a: number) => void>(x: T)")).toBe("foo");
  expect(scopeName("const f = <T,>(x: T) =>")).not.toBe("extends");
  const ts = at(javascript({ typescript: true }), "@Foo(bar(1))\nclass X {\n m() { | }\n}\n");
  expect(crumbs(ts.state, ts.pos).map((c) => c.name)).toEqual(["X", "m"]);
});

test("partPath: the path up to a part", () => {
  expect(partPath(["a", "b", "c.go"], 0)).toBe("a");
  expect(partPath(["a", "b", "c.go"], 1)).toBe("a/b");
  expect(partPath(["a", "b", "c.go"], 2)).toBe("a/b/c.go");
});

test("crumbs: Python classes and functions, Rust structs, traits, impls and functions", () => {
  const py = at(python(), "class Worker(Base):\n    def run(self, x: int):\n        return |x\n");
  expect(crumbs(py.state, py.pos).map((c) => c.name)).toEqual(["Worker", "run"]);

  const rsImpl = at(rust(), "impl<T> Display for Server<T> {\n    pub async fn handle(&self) {\n        let |x = 1;\n    }\n}\n");
  expect(crumbs(rsImpl.state, rsImpl.pos).map((c) => c.name)).toEqual(["Server", "handle"]);

  const rsStruct = at(rust(), "pub(crate) struct Config {\n    |port: u16,\n}\n");
  expect(crumbs(rsStruct.state, rsStruct.pos).map((c) => c.name)).toEqual(["Config"]);

  const rsTrait = at(rust(), "pub trait Runner {\n    fn start(&self) {\n        |();\n    }\n}\n");
  expect(crumbs(rsTrait.state, rsTrait.pos).map((c) => c.name)).toEqual(["Runner", "start"]);

  const rsMod = at(rust(), "pub(crate) mod net {\n    pub fn connect() {\n        let f = || { |1 };\n    }\n}\n");
  expect(crumbs(rsMod.state, rsMod.pos).map((c) => c.name)).toEqual(["net", "connect"]);
});

test("crumbs: C/C++ namespaces, classes, enums, unions, destructors and skipping lambdas", () => {
  const ns = at(cpp(), "namespace app::v2 {\nclass Box {\npublic:\n  ~Box() {\n    auto f = []() { |return 1; };\n  }\n};\n}\n");
  expect(crumbs(ns.state, ns.pos).map((c) => c.name)).toEqual(["app::v2", "Box", "~Box"]);

  const en = at(cpp(), "enum class Color {\n  |Red,\n};\n");
  expect(crumbs(en.state, en.pos).map((c) => c.name)).toEqual(["Color"]);

  const un = at(cpp(), "union Data {\n  |int a;\n};\n");
  expect(crumbs(un.state, un.pos).map((c) => c.name)).toEqual(["Data"]);
});

test("crumbs: Java records and annotations, PHP namespaces/traits/classes", () => {
  const rec = at(java(), "public record Point(int x, int y) {\n  int sum() {\n    return |x + y;\n  }\n}\n");
  expect(crumbs(rec.state, rec.pos).map((c) => c.name)).toEqual(["Point", "sum"]);

  const ann = at(java(), "public @interface Tag {\n  |String value();\n}\n");
  expect(crumbs(ann.state, ann.pos).map((c) => c.name)).toEqual(["Tag"]);

  const ph = at(
    php(),
    "<?php\nnamespace App\\Core {\n  trait Log {\n    public function write($m) {\n      return |$m;\n    }\n  }\n}\n",
  );
  expect(crumbs(ph.state, ph.pos).map((c) => c.name)).toEqual(["App\\Core", "Log", "write"]);
});

test("crumbs: Elixir modules/functions, CSS rules, Svelte scripts, Markdown headings", () => {
  const ex = at(elixir(), "defmodule App.Worker do\n  def run do\n    |1\n  end\nend\n");
  expect(crumbs(ex.state, ex.pos).map((c) => c.name)).toEqual(["App.Worker", "run"]);

  const st = at(css(), "@media (width > 600px) {\n  .card {\n    |color: red;\n  }\n}\n");
  expect(crumbs(st.state, st.pos).map((c) => c.name)).toEqual(["@media (width > 600px)", ".card"]);

  const sv = at(svelte(), "<script>\nfunction greet(name) {\n  return |name;\n}\n</script>\n");
  expect(crumbs(sv.state, sv.pos).map((c) => c.name)).toEqual(["greet"]);

  const md = at(markdown({ base: markdownLanguage }), "# Guide\n\n## Setup\n\n### macOS\n\nText\n\n## Usage\n\n|Run it\n");
  expect(crumbs(md.state, md.pos).map((c) => c.name)).toEqual(["Guide", "Usage"]);
});

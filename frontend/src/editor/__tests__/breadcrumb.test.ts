import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { go } from "@codemirror/lang-go";
import { javascript } from "@codemirror/lang-javascript";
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

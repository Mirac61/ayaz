import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { expect, test } from "vitest";
import { gleam, zig } from "../streams";

// Stream tokenizer tokens as [name, text] pairs, in order; the root node is skipped.
function tokens<S>(lang: StreamParser<S>, src: string): [string, string][] {
  const out: [string, string][] = [];
  StreamLanguage.define(lang)
    .parser.parse(src)
    .iterate({
      enter: (n) => {
        if (n.name !== "Document") {
          out.push([n.name, src.slice(n.from, n.to)]);
        }
      },
    });
  return out;
}

test("zig: comments, strings, numbers, keywords, builtins and types", () => {
  const out = tokens(zig, `// "not a string"\nconst x = 0xFF;\npub fn main() !void {\n  _ = @import("std");\n}\n`);
  expect(out).toContainEqual(["comment", `// "not a string"`]);
  expect(out).toContainEqual(["keyword", "const"]);
  expect(out).toContainEqual(["number", "0xFF"]);
  expect(out).toContainEqual(["keyword", "pub"]);
  expect(out).toContainEqual(["keyword", "fn"]);
  expect(out).toContainEqual(["typeName", "void"]);
  expect(out).toContainEqual(["keyword", "@import"]);
  expect(out).toContainEqual(["string", `"std"`]);
  // a discard is not a type, though it starts like an uppercase name
  expect(out).toContainEqual(["variableName", "_"]);
});

test("zig: a multiline string runs to the end of the line", () => {
  const out = tokens(zig, String.raw`const s = \\hello "not a string`);
  expect(out).toContainEqual(["string", '\\\\hello "not a string']);
});

test("zig: a quote in a comment does not open a string", () => {
  const out = tokens(zig, `// it's "fine"\nconst x = 1;\n`);
  expect(out).toContainEqual(["comment", `// it's "fine"`]);
  expect(out.find(([, text]) => text === "fine")).toBeUndefined();
});

test("zig: character literals with escapes are one string", () => {
  for (const c of [String.raw`'a'`, String.raw`'\''`, String.raw`'\x41'`, String.raw`'\u{1F600}'`, `'😀'`]) {
    expect(tokens(zig, `const c = ${c};`)).toContainEqual(["string", c]);
  }
});

test("gleam: comments, strings, numbers, keywords and types", () => {
  const out = tokens(gleam, `pub fn main() {\n  // "not a string"\n  echo x\n  let x = 1\n  io.println("hi \\"x\\"")\n}\n`);
  expect(out).toContainEqual(["comment", `// "not a string"`]);
  expect(out).toContainEqual(["keyword", "pub"]);
  expect(out).toContainEqual(["keyword", "fn"]);
  expect(out).toContainEqual(["keyword", "let"]);
  expect(out).toContainEqual(["keyword", "echo"]);
  expect(out).toContainEqual(["number", "1"]);
  expect(out).toContainEqual(["string", `"hi \\"x\\""`]);
});

test("gleam: a string may run over a line end", () => {
  const out = tokens(gleam, `let s = "one\ntwo"\n`);
  expect(out.filter(([name]) => name === "string").map(([, text]) => text)).toEqual([`"one`, `two"`]);
});

test("gleam: constructors and types start with a capital", () => {
  const out = tokens(gleam, `pub type User {\n  Ok(Int)\n}\n`);
  expect(out).toContainEqual(["keyword", "type"]);
  expect(out).toContainEqual(["typeName", "User"]);
  expect(out).toContainEqual(["typeName", "Ok"]);
  expect(out).toContainEqual(["typeName", "Int"]);
});

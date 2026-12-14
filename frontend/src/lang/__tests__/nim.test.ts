import { expect, test } from "vitest";
import { nim } from "../nim";

// Stream tokenizer tokens as [name, text] pairs, in order; the root node is skipped.
function tokens(src: string): [string, string][] {
  const out: [string, string][] = [];
  nim.parser.parse(src).iterate({
    enter: (n) => {
      if (n.name !== "Document") {
        out.push([n.name, src.slice(n.from, n.to)]);
      }
    },
  });
  return out;
}

test("raw strings keep backslashes literal and end before the next string", () => {
  expect(tokens(`r"C:\\" & "tail"`)).toEqual([
    ["string", `r"C:\\"`],
    ["operator", "&"],
    ["string", `"tail"`],
  ]);
});

test("raw strings take a doubled quote", () => {
  expect(tokens(`r"he""llo"`)).toEqual([["string", `r"he""llo"`]]);
});

test("character literals take hex, Unicode and decimal escapes", () => {
  expect(tokens("'\\x41' '\\u0041' '\\123'")).toEqual([
    ["string", "'\\x41'"],
    ["string", "'\\u0041'"],
    ["string", "'\\123'"],
  ]);
});

test("a backtick operator ends the definition marker", () => {
  // `proc `+`(a, b: int)` defines the operator; the first parameter is no definition
  const out = tokens("proc `+`(a, b: int)");
  expect(out.find(([, text]) => text === "a")?.[0]).toBe("variableName");
});
